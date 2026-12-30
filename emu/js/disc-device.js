// Gives the core access to a disc image through disc-worker.js.
import { VERSION } from './version.js';

const CHUNK = 1024 * 1024;
// Fields of the block shared with the core, as 32-bit integers
const FILE_SIZE_LO = 4, FILE_SIZE_HI = 5, REQUESTS = 6, HITS = 7, MISSES = 8, CACHED = 9;

export class DiscDevice {
  constructor(onError) {
    this.file = null;
    this.nextId = 0;
    this.pending = new Map();
    this.worker = new Worker(new URL(`./disc-worker.js?v=${VERSION}`, import.meta.url));
    this.worker.onerror = (e) => onError(e.message);
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'error') {
        onError(`Disc read failed: ${data.message}`);
        return;
      }
      const request = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data.bytes);
    };
  }

  open(file) {
    this.file = file;
    this.worker.postMessage({ type: 'open', file });
  }

  // For use from JavaScript, only before connect().
  readBytes(offset, size) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'read', id, offset, size });
    });
  }

  // Hands the worker over to the core. From here on it only answers the core.
  connect(core) {
    const channel = core._getDiscChannel();
    this.fields = new Uint32Array(core.wasmMemory.buffer, channel, 10);
    this.fields[FILE_SIZE_LO] = this.file.size % 2 ** 32;
    this.fields[FILE_SIZE_HI] = Math.floor(this.file.size / 2 ** 32);
    this.worker.postMessage({ type: 'serve', memory: core.wasmMemory, channel });
  }

  get stats() {
    const f = this.fields;
    if (!f) return null;
    return {
      requests: f[REQUESTS],
      hits: f[HITS],
      misses: f[MISSES],
      cachedChunks: f[CACHED],
      bytesFromDisk: f[MISSES] * CHUNK,
    };
  }
}
