// Reads the disc image in 1 MB chunks, straight into the emulator's memory.
//
// The game stops until its chunk arrives, and some drives take a second or more to answer
// now and then. So whenever this thread has nothing to do, it reads ahead:
//   1. the chunks that follow the last request, which are likely to be needed next;
//   2. then the rest of the disc, so the system has it cached in memory.
const CHUNK = 1024 * 1024;
const AHEAD = 24; // chunks to keep ready after the last request
const MAX_READY = (navigator.deviceMemory ?? 4) >= 8 ? 384 : 96;

const REQUEST = 1, DONE = 2;
// Fields of the block shared with the core, as 32-bit integers
const STATE = 0, BUFFER = 1, CHUNK_INDEX = 2, RESULT = 3;

const reader = new FileReaderSync();
const ready = new Map(); // chunk index -> Uint8Array, oldest first
let file = null;

const read = (offset, size) =>
  new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, offset + size)));

function getChunk(index) {
  let data = ready.get(index);
  if (data) ready.delete(index); // added again below, as the most recent
  else data = read(index * CHUNK, CHUNK);
  ready.set(index, data);
  if (ready.size > MAX_READY) ready.delete(ready.keys().next().value);
  return data;
}

// Never returns: from here on, this thread only talks to the core through shared memory.
function serve(memory, channel) {
  const slot = channel / 4;
  const chunkCount = Math.ceil(file.size / CHUNK);
  let last = 0; // last chunk the game asked for
  let ahead = 0; // how many chunks after it are ready
  let warm = 0; // how much of the disc was read once

  for (;;) {
    const ints = new Int32Array(memory.buffer);
    const state = Atomics.load(ints, slot + STATE);

    if (state === REQUEST) {
      let size = 0;
      try {
        last = ints[slot + CHUNK_INDEX] >>> 0;
        ahead = 0;
        const data = getChunk(last);
        // Memory can grow, so always use a fresh view.
        new Uint8Array(memory.buffer).set(data, ints[slot + BUFFER] >>> 0);
        size = data.length;
      } catch (err) {
        self.postMessage({ type: 'error', message: err.message });
      }
      ints[slot + RESULT] = size;
      Atomics.store(ints, slot + STATE, DONE);
      Atomics.notify(ints, slot + STATE);
      continue;
    }

    // Read one chunk at a time, so a request never waits for more than one of them.
    try {
      if (ahead < AHEAD && last + ahead + 1 < chunkCount) {
        ahead++;
        if (!ready.has(last + ahead)) getChunk(last + ahead);
        continue;
      }
      if (warm < chunkCount) {
        read(warm++ * CHUNK, CHUNK); // not kept here, the system caches it
        continue;
      }
    } catch {
      warm = chunkCount; // the error is reported if the game needs that part
      ahead = AHEAD;
    }
    Atomics.wait(ints, slot + STATE, state);
  }
}

self.onmessage = ({ data: msg }) => {
  if (msg.type === 'open') file = msg.file;
  if (msg.type === 'serve') serve(msg.memory, msg.channel);
  if (msg.type === 'read') {
    try {
      self.postMessage({ type: 'data', id: msg.id, bytes: read(msg.offset, msg.size) });
    } catch (err) {
      self.postMessage({ type: 'data', id: msg.id, error: err.message });
    }
  }
};
