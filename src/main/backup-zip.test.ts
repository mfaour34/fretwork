import { randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  type ZipLimits,
  ZipError,
  crc32,
  extractEntry,
  readZipEntries,
  writeZip,
} from './backup-zip';

const LIMITS: ZipLimits = { maxEntries: 100, maxEntryBytes: 1 << 20, maxTotalBytes: 4 << 20 };

/** Offsets of each central directory record. */
function centralRecords(zip: Buffer): number[] {
  const found: number[] = [];
  for (let at = zip.indexOf('PK\x01\x02'); at !== -1; at = zip.indexOf('PK\x01\x02', at + 1)) {
    found.push(at);
  }
  return found;
}

function readAll(zip: Buffer, limits: ZipLimits = LIMITS): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readZipEntries(zip, limits)) {
    out[entry.name] = extractEntry(zip, entry).toString('utf8');
  }
  return out;
}

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('writeZip + readZipEntries', () => {
  it('round-trips stored, deflated and empty files', () => {
    const noise = randomBytes(2000);
    const zip = writeZip([
      { name: 'a.json', data: Buffer.from('{"x":1}') },
      { name: 'dir/long.txt', data: Buffer.from('la '.repeat(5000)) },
      { name: 'dir/empty', data: new Uint8Array(0) },
      { name: 'noise.bin', data: noise },
    ]);
    const entries = readZipEntries(zip, LIMITS);
    expect(entries.map((e) => e.name)).toEqual([
      'a.json',
      'dir/long.txt',
      'dir/empty',
      'noise.bin',
    ]);
    expect(entries.find((e) => e.name === 'dir/long.txt')?.method).toBe(8);
    expect(entries.find((e) => e.name === 'noise.bin')?.method).toBe(0);
    const files = readAll(zip);
    expect(files['dir/long.txt']).toBe('la '.repeat(5000));
    expect(files['dir/empty']).toBe('');
    expect(
      extractEntry(
        zip,
        entries.find((e) => e.name === 'noise.bin')!,
      ).equals(noise),
    ).toBe(true);
  });

  it('keeps non-ASCII names', () => {
    const zip = writeZip([{ name: 'songs/Für Elise.gp', data: Buffer.from('x') }]);
    expect(readZipEntries(zip, LIMITS)[0]?.name).toBe('songs/Für Elise.gp');
  });

  it('reads an archive with a comment after the directory', () => {
    const zip = writeZip([{ name: 'a', data: Buffer.from('hi') }]);
    const comment = Buffer.from('made by hand');
    zip.writeUInt16LE(comment.length, zip.length - 2);
    expect(readAll(Buffer.concat([zip, comment]))).toEqual({ a: 'hi' });
  });
});

describe('readZipEntries refuses', () => {
  const good = writeZip([
    { name: 'a.txt', data: Buffer.from('hello hello hello hello') },
    { name: 'b.txt', data: Buffer.from('world') },
  ]);

  it('things that are not zips', () => {
    expect(() => readZipEntries(Buffer.from('hello'), LIMITS)).toThrow(ZipError);
    expect(() => readZipEntries(randomBytes(4096), LIMITS)).toThrow(ZipError);
    expect(() => readZipEntries(good.subarray(0, good.length - 30), LIMITS)).toThrow(ZipError);
  });

  it('a truncated archive', () => {
    // Drop the first file's bytes: every offset now points at the wrong place.
    expect(() => readZipEntries(good.subarray(20), LIMITS)).toThrow(ZipError);
  });

  it('a file whose bytes were changed (CRC check)', () => {
    const zip = Buffer.from(writeZip([{ name: 'a.bin', data: randomBytes(64) }]));
    const [entry] = readZipEntries(zip, LIMITS);
    zip[entry!.dataOffset + 10] = zip[entry!.dataOffset + 10]! ^ 0xff;
    expect(() => extractEntry(zip, entry!)).toThrow(ZipError);
  });

  it('encrypted entries and unknown compression', () => {
    const encrypted = Buffer.from(good);
    encrypted.writeUInt16LE(0x0801, centralRecords(encrypted)[0]! + 8);
    expect(() => readZipEntries(encrypted, LIMITS)).toThrow(/Encrypted/);

    const bzip = Buffer.from(good);
    bzip.writeUInt16LE(12, centralRecords(bzip)[0]! + 10);
    expect(() => readZipEntries(bzip, LIMITS)).toThrow(/compression/);
  });

  it('symbolic links', () => {
    const link = Buffer.from(good);
    const at = centralRecords(link)[0]!;
    link.writeUInt16LE((3 << 8) | 20, at + 4); // made on Unix
    link.writeUInt32LE((0o120777 << 16) >>> 0, at + 38);
    expect(() => readZipEntries(link, LIMITS)).toThrow(/Symbolic link/);
  });

  it('files over the size and count limits', () => {
    expect(() => readZipEntries(good, { ...LIMITS, maxEntryBytes: 10 })).toThrow(/too big/);
    expect(() => readZipEntries(good, { ...LIMITS, maxTotalBytes: 25 })).toThrow(/too big/);
    expect(() => readZipEntries(good, { ...LIMITS, maxEntries: 1 })).toThrow(/Too many/);
  });

  it('a file that inflates past its stated size (zip bomb)', () => {
    const big = Buffer.alloc(1 << 20); // 1 MiB of zeros deflates to about 1 KiB
    const zip = Buffer.from(writeZip([{ name: 'bomb', data: big }]));
    const at = centralRecords(zip)[0]!;
    zip.writeUInt32LE(100, at + 24); // claim 100 bytes
    const [entry] = readZipEntries(zip, LIMITS);
    expect(entry?.size).toBe(100);
    expect(() => extractEntry(zip, entry!)).toThrow(ZipError);
    expect(deflateRawSync(big).length).toBeLessThan(5000);
  });

  it('two entries that share the same bytes', () => {
    const zip = Buffer.from(good);
    const [first, second] = centralRecords(zip);
    // Point the second entry at the first one's local header (same name length).
    zip.writeUInt32LE(zip.readUInt32LE(first! + 42), second! + 42);
    zip.write('a', second! + 46, 'latin1');
    expect(() => readZipEntries(zip, LIMITS)).toThrow(ZipError);
  });

  it('a central name that differs from the local one', () => {
    const zip = Buffer.from(good);
    zip.write('c', centralRecords(zip)[0]! + 46, 'latin1');
    expect(() => readZipEntries(zip, LIMITS)).toThrow(/Damaged/);
  });
});
