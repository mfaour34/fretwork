// A small, strict .zip writer and reader for profile backups (backup.ts). Built on
// node:zlib so no package is needed. It handles plain zips only: no zip64, encryption,
// multi-disk archives or symlinks. Anything unusual is refused rather than guessed at.
// Reading never touches the disk; extractEntry checks each file's size and CRC-32.

import { deflateRawSync, inflateRawSync } from 'node:zlib';

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipInput {
  /** Path inside the archive, '/' separated, no leading '/'. */
  name: string;
  data: Uint8Array;
  modified?: Date;
}

export interface ZipEntry {
  name: string;
  isDirectory: boolean;
  /** 0 = stored, 8 = deflated. */
  method: number;
  size: number;
  compressedSize: number;
  crc32: number;
  /** Where the entry's local header starts in the archive. */
  localOffset: number;
  /** Where the entry's (compressed) bytes start in the archive. */
  dataOffset: number;
}

export interface ZipLimits {
  maxEntries: number;
  /** Largest single file, uncompressed. */
  maxEntryBytes: number;
  /** All files together, uncompressed. */
  maxTotalBytes: number;
}

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;
const LOCAL_SIZE = 30;
const CENTRAL_SIZE = 46;
const END_SIZE = 22;
const UTF8_FLAG = 0x0800;
const VERSION = 20; // 2.0: deflate, folders

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = (CRC_TABLE[(crc ^ data[i]!) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Builds a zip in memory. Files are deflated unless that doesn't make them smaller. */
export function writeZip(files: readonly ZipInput[], now: Date = new Date()): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    if (!file.name || file.name.startsWith('/') || file.name.includes('\\')) {
      throw new ZipError(`Bad name for a zip entry: ${file.name}`);
    }
    const name = Buffer.from(file.name, 'utf8');
    const raw = Buffer.from(file.data.buffer, file.data.byteOffset, file.data.byteLength);
    const deflated = deflateRawSync(raw);
    const method = deflated.length < raw.length ? 8 : 0;
    const body = method === 8 ? deflated : raw;
    const crc = crc32(raw);
    const stamp = dosDateTime(file.modified ?? now);
    if (raw.length >= 0xffffffff || offset >= 0xffffffff) throw new ZipError('Backup too big');

    const local = Buffer.alloc(LOCAL_SIZE);
    local.writeUInt32LE(LOCAL_SIG, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(CENTRAL_SIZE);
    central.writeUInt32LE(CENTRAL_SIG, 0);
    central.writeUInt16LE(VERSION, 4);
    central.writeUInt16LE(VERSION, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);

    locals.push(local, name, body);
    centrals.push(central, name);
    offset += LOCAL_SIZE + name.length + body.length;
  }
  if (files.length > 0xffff) throw new ZipError('Too many files for a zip');
  const centralSize = centrals.reduce((sum, b) => sum + b.length, 0);
  const end = Buffer.alloc(END_SIZE);
  end.writeUInt32LE(END_SIG, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function findEnd(zip: Buffer): number {
  const lowest = Math.max(0, zip.length - END_SIZE - 0xffff);
  for (let at = zip.length - END_SIZE; at >= lowest; at--) {
    // The comment must run exactly to the end of the file, or this is a false match.
    if (
      zip.readUInt32LE(at) === END_SIG &&
      at + END_SIZE + zip.readUInt16LE(at + 20) === zip.length
    ) {
      return at;
    }
  }
  throw new ZipError('Not a zip file');
}

/**
 * Reads and checks the archive's directory: every entry must be a plain stored or
 * deflated file (or a folder), lie inside the archive, not overlap another, and stay
 * within the limits. Names are returned as written; the caller checks they are safe paths.
 */
export function readZipEntries(zip: Buffer, limits: ZipLimits): ZipEntry[] {
  if (zip.length < END_SIZE) throw new ZipError('Not a zip file');
  const end = findEnd(zip);
  const disk = zip.readUInt16LE(end + 4);
  const centralDisk = zip.readUInt16LE(end + 6);
  const countHere = zip.readUInt16LE(end + 8);
  const count = zip.readUInt16LE(end + 10);
  const centralSize = zip.readUInt32LE(end + 12);
  const centralOffset = zip.readUInt32LE(end + 16);
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new ZipError('zip64 archives are not supported');
  }
  if (disk !== 0 || centralDisk !== 0 || countHere !== count) {
    throw new ZipError('Multi-part archives are not supported');
  }
  if (count > limits.maxEntries) throw new ZipError(`Too many files (${count})`);
  if (centralOffset + centralSize > end) throw new ZipError('Damaged zip directory');

  const entries: ZipEntry[] = [];
  let total = 0;
  let at = centralOffset;
  for (let i = 0; i < count; i++) {
    if (at + CENTRAL_SIZE > centralOffset + centralSize || zip.readUInt32LE(at) !== CENTRAL_SIG) {
      throw new ZipError('Damaged zip directory');
    }
    const madeBy = zip.readUInt16LE(at + 4);
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16);
    const compressedSize = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const startDisk = zip.readUInt16LE(at + 34);
    const external = zip.readUInt32LE(at + 38);
    const localOffset = zip.readUInt32LE(at + 42);
    const nameEnd = at + CENTRAL_SIZE + nameLength;
    if (nameEnd + extraLength + commentLength > centralOffset + centralSize) {
      throw new ZipError('Damaged zip directory');
    }
    const nameBytes = zip.subarray(at + CENTRAL_SIZE, nameEnd);
    const name = nameBytes.toString(flags & UTF8_FLAG ? 'utf8' : 'latin1');
    at = nameEnd + extraLength + commentLength;

    if (flags & 0x0041) throw new ZipError(`Encrypted file: ${name}`);
    if (method !== 0 && method !== 8) throw new ZipError(`Unsupported compression: ${name}`);
    if (size === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new ZipError('zip64 archives are not supported');
    }
    if (startDisk !== 0) throw new ZipError('Multi-part archives are not supported');
    // Made on Unix (high byte 3): the top 16 bits of the external attributes are the mode.
    if (madeBy >> 8 === 3 && ((external >>> 16) & 0o170000) === 0o120000) {
      throw new ZipError(`Symbolic link: ${name}`);
    }
    const isDirectory = name.endsWith('/');
    if (isDirectory && size !== 0) throw new ZipError(`Damaged folder entry: ${name}`);
    if (method === 0 && compressedSize !== size) throw new ZipError(`Damaged file: ${name}`);
    if (size > limits.maxEntryBytes) throw new ZipError(`File too big: ${name}`);
    total += size;
    if (total > limits.maxTotalBytes) throw new ZipError('Files too big in total');

    if (localOffset + LOCAL_SIZE > centralOffset || zip.readUInt32LE(localOffset) !== LOCAL_SIG) {
      throw new ZipError(`Damaged file: ${name}`);
    }
    const localNameLength = zip.readUInt16LE(localOffset + 26);
    const localExtraLength = zip.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + LOCAL_SIZE + localNameLength + localExtraLength;
    if (
      localNameLength !== nameLength ||
      !zip
        .subarray(localOffset + LOCAL_SIZE, localOffset + LOCAL_SIZE + nameLength)
        .equals(nameBytes)
    ) {
      throw new ZipError(`Damaged file: ${name}`);
    }
    if (dataOffset + compressedSize > centralOffset) throw new ZipError(`Damaged file: ${name}`);
    entries.push({
      name,
      isDirectory,
      method,
      size,
      compressedSize,
      crc32: crc,
      localOffset,
      dataOffset,
    });
  }

  // Entries that share bytes are a known zip-bomb trick; a real archive never does it.
  const byOffset = [...entries].sort((a, b) => a.localOffset - b.localOffset);
  for (let i = 1; i < byOffset.length; i++) {
    const previous = byOffset[i - 1]!;
    if (previous.dataOffset + previous.compressedSize > byOffset[i]!.localOffset) {
      throw new ZipError('Overlapping files in the archive');
    }
  }
  return entries;
}

/** The entry's bytes, decompressed, with its size and CRC-32 checked. */
export function extractEntry(zip: Buffer, entry: ZipEntry): Buffer {
  const body = zip.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  let data: Buffer;
  if (entry.method === 0) {
    data = Buffer.from(body);
  } else {
    try {
      // maxOutputLength stops a file that inflates past its stated size (a zip bomb).
      data = inflateRawSync(body, { maxOutputLength: Math.max(1, entry.size) });
    } catch {
      throw new ZipError(`Damaged file: ${entry.name}`);
    }
  }
  if (data.length !== entry.size || crc32(data) !== entry.crc32) {
    throw new ZipError(`Damaged file: ${entry.name}`);
  }
  return data;
}
