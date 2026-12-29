// Reads the ISO 9660 directory to find SYSTEM.CNF, which names the game's boot file.
const SECTOR = 2048;
const ascii = new TextDecoder('ascii');

export async function readDiscInfo(device) {
  const pvd = await device.readBytes(16 * SECTOR, SECTOR);
  if (ascii.decode(pvd.subarray(1, 6)) !== 'CD001') return null; // not a plain ISO

  const volume = ascii.decode(pvd.subarray(40, 72)).trim();
  const view = new DataView(pvd.buffer);
  const rootLba = view.getUint32(156 + 2, true);
  const rootSize = Math.min(view.getUint32(156 + 10, true), 1024 * 1024);

  const dir = await device.readBytes(rootLba * SECTOR, rootSize);
  const entry = findFile(dir, 'SYSTEM.CNF');
  if (!entry) return { volume, serial: null, isPs2: false };

  const cnf = ascii.decode(
    await device.readBytes(entry.lba * SECTOR, Math.min(entry.size, SECTOR)),
  );
  const boot = /BOOT2\s*=\s*cdrom0:\\?([^;\s]+)/i.exec(cnf);
  return {
    volume,
    serial: boot ? boot[1].replace('_', '-').replace('.', '') : null,
    isPs2: Boolean(boot),
  };
}

function findFile(dir, name) {
  const view = new DataView(dir.buffer);
  let pos = 0;
  while (pos < dir.length) {
    const length = dir[pos];
    if (length === 0) {
      pos = (Math.floor(pos / SECTOR) + 1) * SECTOR; // entries never cross a sector
      continue;
    }
    const nameLength = dir[pos + 32];
    const entryName = ascii.decode(dir.subarray(pos + 33, pos + 33 + nameLength));
    if (entryName.split(';')[0].toUpperCase() === name) {
      return { lba: view.getUint32(pos + 2, true), size: view.getUint32(pos + 10, true) };
    }
    pos += length;
  }
  return null;
}
