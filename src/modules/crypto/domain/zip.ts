// A ZIP archive without compression: enough to hand over a folder of text files as one download.

export interface ZipEntry { name: string; text: string }

let table: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      table[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTime(date: Date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

export function zip(entries: readonly ZipEntry[], at = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const { time, day } = dosTime(at);
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = encoder.encode(entry.text);
    const crc = crc32(data);

    // Shared fields of both headers: version, UTF-8 name flag, stored, time, date, crc, sizes, name length.
    const fields = (view: DataView, at0: number) => {
      view.setUint16(at0, 20, true);
      view.setUint16(at0 + 2, 0x0800, true);
      view.setUint16(at0 + 4, 0, true);
      view.setUint16(at0 + 6, time, true);
      view.setUint16(at0 + 8, day, true);
      view.setUint32(at0 + 10, crc, true);
      view.setUint32(at0 + 14, data.length, true);
      view.setUint32(at0 + 18, data.length, true);
      view.setUint16(at0 + 22, name.length, true);
    };

    const header = new Uint8Array(30 + name.length);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x04034b50, true);
    fields(headerView, 4);
    header.set(name, 30);
    local.push(header, data);

    const record = new Uint8Array(46 + name.length);
    const recordView = new DataView(record.buffer);
    recordView.setUint32(0, 0x02014b50, true);
    recordView.setUint16(4, 20, true);
    fields(recordView, 6);
    recordView.setUint32(42, offset, true);
    record.set(name, 46);
    central.push(record);

    offset += header.length + data.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let position = 0;
  for (const part of [...local, ...central, end]) {
    out.set(part, position);
    position += part.length;
  }
  return out;
}
