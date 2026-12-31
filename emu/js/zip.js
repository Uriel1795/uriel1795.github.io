// Just enough ZIP to download saves and to load them again. Files are stored without compression, but
// compressed ones can be read too, for when someone unpacks a backup and packs it again.
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
function crc32(data) {
  let crc = ~0;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

const dosTime = (d) => (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
const dosDate = (d) => ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
const fromDos = (date, time) => new Date(
  1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime();

// Adds a file to an existing zip
export function addToZip(bytes, file) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  const count = view.getUint16(end + 10, true) + 1;
  const size = view.getUint32(end + 12, true);
  const start = view.getUint32(end + 16, true);
  const added = zipParts([file], start);
  const newEnd = bytes.slice(end, end + 22);
  const endView = new DataView(newEnd.buffer);
  endView.setUint16(8, count, true);
  endView.setUint16(10, count, true);
  endView.setUint32(12, size + added.directorySize, true);
  endView.setUint32(16, added.offset, true);
  endView.setUint16(20, 0, true);
  return new Blob([bytes.subarray(0, start), ...added.parts, bytes.subarray(start, start + size), ...added.directory, newEnd]);
}

// files: [{ name, data, time }], folders have a name that ends with "/"
function zipParts(files, offset) {
  const parts = [];
  const directory = [];
  for (const { name, data, time } of files) {
    const nameBytes = new TextEncoder().encode(name);
    const date = new Date(time);
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(2, 0x800, true); // names are UTF-8
    common.setUint16(6, dosTime(date), true);
    common.setUint16(8, dosDate(date), true);
    common.setUint32(10, crc32(data), true);
    common.setUint32(14, data.length, true);
    common.setUint32(18, data.length, true);
    common.setUint16(22, nameBytes.length, true);

    const end = new DataView(new ArrayBuffer(14)); // comment size, disk, attributes and position
    end.setUint32(10, offset, true);
    directory.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), common, end, nameBytes);
    parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), common, nameBytes, data);
    offset += 30 + nameBytes.length + data.length;
  }
  return { parts, directory, offset, directorySize: directory.reduce((total, part) => total + part.byteLength, 0) };
}

export function makeZip(files) {
  const { parts, directory, offset, directorySize: size } = zipParts(files, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}

async function inflate(data, size) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const result = new Uint8Array(size);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > size) throw new Error('bad size');
    result.set(value, offset);
    offset += value.length;
  }
  if (offset !== size) throw new Error('bad size');
  return result;
}

// Only unpacks the files that wanted(name) returns true for
export async function readZip(buffer, wanted, maxSize) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');

  const files = [];
  let total = 0;
  let position = view.getUint32(end + 16, true);
  for (let count = view.getUint16(end + 10, true); count > 0; count--) {
    if (view.getUint32(position, true) !== 0x02014b50) throw new Error('damaged');
    const method = view.getUint16(position + 10, true);
    const time = fromDos(view.getUint16(position + 14, true), view.getUint16(position + 12, true));
    const crc = view.getUint32(position + 16, true);
    const packedSize = view.getUint32(position + 20, true);
    const size = view.getUint32(position + 24, true);
    const nameSize = view.getUint16(position + 28, true);
    const local = view.getUint32(position + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, position + 46, nameSize)).replaceAll('\\', '/');
    position += 46 + nameSize + view.getUint16(position + 30, true) + view.getUint16(position + 32, true);
    if (!wanted(name)) continue;

    total += size;
    if (total > maxSize) throw new Error('too big');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const packed = new Uint8Array(buffer, start, packedSize);
    if (method !== 0 && method !== 8) throw new Error('unknown compression');
    const data = method === 8 ? await inflate(packed, size) : packed.slice();
    if (data.length !== size || crc32(data) !== crc) throw new Error('damaged');
    files.push({ name, data, time });
  }
  return files;
}
