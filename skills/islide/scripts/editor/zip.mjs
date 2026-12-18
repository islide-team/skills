import { Readable } from 'node:stream';
import { createInflateRaw } from 'node:zlib';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(chunk, previous = 0) {
  let crc = (previous ^ 0xffffffff) >>> 0;
  for (let i = 0; i < chunk.length; i++) {
    crc = CRC32_TABLE[(crc ^ chunk[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function check(condition) {
  if (!condition) throw new Error('Invalid ZIP');
}

async function readAt(file, start, length) {
  const bytes = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(bytes, offset, length - offset, start + offset);
    check(bytesRead > 0);
    offset += bytesRead;
  }
  return bytes;
}

function readAhead(file, end) {
  let offset = 0;
  let window = Buffer.alloc(0);
  return async (start, length) => {
    check(start + length <= end);
    if (start < offset || start + length > offset + window.length) {
      offset = start;
      window = await readAt(file, start, Math.min(end - start, Math.max(length, 128 * 1024)));
    }
    return window.subarray(start - offset, start - offset + length);
  };
}

function checkExtra(extra) {
  for (let at = 0; at < extra.length;) {
    check(at + 4 <= extra.length);
    const kind = extra.readUInt16LE(at);
    // ZIP64, alternate names/encodings, and encryption are outside this ZIP subset.
    check(![0x0001, 0x0008, 0x0017, 0x7075, 0x9901].includes(kind));
    at += 4 + extra.readUInt16LE(at + 2);
    check(at <= extra.length);
  }
}

export async function listZip(file, size, limit) {
  // Ordinary, single-disk ZIP: STORED or DEFLATE, with optional 32-bit data descriptors.
  const tail = await readAt(file, Math.max(0, size - 65557), Math.min(size, 65557));
  let end = tail.length - 22;
  while (end >= 0 && (tail.readUInt32LE(end) !== 0x06054b50 ||
    end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end--;
  check(end >= 0);
  const count = tail.readUInt16LE(end + 10);
  const start = tail.readUInt32LE(end + 16);
  const centralSize = tail.readUInt32LE(end + 12);
  check(tail.readUInt32LE(end + 4) === 0 && tail.readUInt16LE(end + 8) === count);
  check(count > 0 && count <= 10000 && start + centralSize === size - tail.length + end);

  const entries = [];
  const names = new Set();
  const central = readAhead(file, start + centralSize);
  let expanded = 0;
  let at = start;
  for (let i = 0; i < count; i++) {
    check(at + 46 <= start + centralSize);
    const header = await central(at, 46);
    const flags = header.readUInt16LE(8);
    const method = header.readUInt16LE(10);
    const crc = header.readUInt32LE(16);
    const packed = header.readUInt32LE(20);
    const length = header.readUInt32LE(24);
    const nameLength = header.readUInt16LE(28);
    const extraLength = header.readUInt16LE(30);
    const offset = header.readUInt32LE(42);
    const next = at + 46 + nameLength + extraLength + header.readUInt16LE(32);
    check(header.readUInt32LE(0) === 0x02014b50 && header.readUInt16LE(34) === 0);
    check((flags & ~0x080e) === 0 && (method === 8 || (method === 0 && packed === length)));
    check(nameLength > 0 && nameLength <= 4096 && next <= start + centralSize && offset + 30 + nameLength + packed <= start);
    expanded += length;
    check(expanded <= limit);
    const fields = await central(at + 46, nameLength + extraLength);
    const nameBytes = Buffer.from(fields.subarray(0, nameLength));
    check((flags & 0x0800) !== 0 || nameBytes.every(byte => byte < 128));
    const name = utf8.decode(nameBytes);
    const folded = name.toUpperCase().toLowerCase();
    check(!/[\\:\x00-\x1f\x7f]/.test(name) && !name.startsWith('/') && !name.split('/').includes('..'));
    check(!names.has(folded));
    checkExtra(fields.subarray(nameLength));
    names.add(folded);
    entries.push({ name, nameBytes, flags, method, crc, packed, length, offset, mode: header.readUInt32LE(38) >>> 16 });
    at = next;
  }
  check(at === start + centralSize);

  entries.sort((left, right) => left.offset - right.offset);
  const localHeader = readAhead(file, start);
  at = 0;
  for (const entry of entries) {
    const { flags, method, nameBytes, crc, packed, length, offset } = entry;
    check(offset === at);
    const local = await localHeader(offset, 30);
    check(local.readUInt32LE(0) === 0x04034b50 && local.readUInt16LE(6) === flags &&
      local.readUInt16LE(8) === method && local.readUInt16LE(26) === nameBytes.length);
    const extraLength = local.readUInt16LE(28);
    entry.start = offset + 30 + nameBytes.length + extraLength;
    at = entry.start + packed;
    check(at <= start);
    const fields = await localHeader(offset + 30, nameBytes.length + extraLength);
    check(nameBytes.equals(fields.subarray(0, nameBytes.length)));
    checkExtra(fields.subarray(nameBytes.length));
    const matches = (record, pos) => record.readUInt32LE(pos) === crc &&
      record.readUInt32LE(pos + 4) === packed && record.readUInt32LE(pos + 8) === length;
    if (flags & 8) {
      check(matches(local, 14) || (local.readUInt32LE(14) === 0 && local.readBigUInt64LE(18) === 0n));
      check(at + 12 <= start);
      const descriptor = await localHeader(at, Math.min(16, start - at));
      if (descriptor.length === 16 && descriptor.readUInt32LE(0) === 0x08074b50 && matches(descriptor, 4)) {
        at += 16;
      } else {
        check(matches(descriptor, 0));
        at += 12;
      }
    } else {
      check(matches(local, 14));
    }
  }
  check(at === start);
  return entries;
}

async function* zipChunks(file, { start, packed }) {
  for (let offset = 0; offset < packed; offset += 65536) {
    yield await readAt(file, start + offset, Math.min(65536, packed - offset));
  }
}

export async function* entryBytes(file, entry) {
  let length = 0;
  let crc = 0;
  const input = Readable.from(zipChunks(file, entry));
  const inflate = entry.method === 8 ? createInflateRaw() : null;
  if (inflate) input.on('error', error => inflate.destroy(error)).pipe(inflate);
  try {
    for await (const chunk of inflate ?? input) {
      length += chunk.length;
      check(length <= entry.length);
      crc = crc32(chunk, crc);
      yield chunk;
    }
    check(length === entry.length && crc === entry.crc && (!inflate || inflate.bytesWritten === entry.packed));
  } finally {
    input.destroy();
    inflate?.destroy();
  }
}
