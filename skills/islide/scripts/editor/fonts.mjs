import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import { privateTempDir, pruneExpired } from '../temp.mjs';

const FONT_LIMIT = 64 * 1024 * 1024;
const COLLECTION_LIMIT = 128 * 1024 * 1024;
const APPLE_ASSETS = '/System/Library/AssetsV2';
const CACHE_NAME = /^fallback-[a-f0-9]{24}\.ttc$/;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const unavailable = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']);

async function directoryEntries(path) {
  try {
    return (await readdir(path, { withFileTypes: true })).filter(entry => entry.isDirectory())
      .map(entry => entry.name).sort();
  } catch (error) {
    if (!unavailable.has(error.code)) throw error;
    return [];
  }
}

async function* candidates() {
  switch (process.platform) {
    case 'darwin':
      yield [{ path: '/System/Library/Fonts/PingFang.ttc', faces: ['PingFangSC-Regular', 'PingFangSC-Semibold'] }];
      for (const catalog of await directoryEntries(APPLE_ASSETS)) {
        if (!/^com_apple_MobileAsset_Font\d*$/.test(catalog)) continue;
        const directory = join(APPLE_ASSETS, catalog);
        for (const asset of await directoryEntries(directory)) {
          if (/^[a-f0-9]+\.asset$/.test(asset)) {
            yield [{ path: join(directory, asset, 'AssetData', 'PingFang.ttc'), faces: ['PingFangSC-Regular', 'PingFangSC-Semibold'] }];
          }
        }
      }
      yield [{ path: '/System/Library/Fonts/Supplemental/Arial Unicode.ttf' }];
      break;
    case 'win32': {
      const root = process.env.SystemRoot || process.env.WINDIR;
      if (root && isAbsolute(root)) {
        const fontsDir = join(root, 'Fonts');
        yield [
          { path: join(fontsDir, 'msyh.ttc'), faces: ['MicrosoftYaHei'] },
          { path: join(fontsDir, 'msyhbd.ttc'), faces: ['MicrosoftYaHei-Bold'], optional: true },
        ];
        yield [
          { path: join(fontsDir, 'Deng.ttf') },
          { path: join(fontsDir, 'Dengb.ttf'), optional: true },
        ];
        yield [{ path: join(fontsDir, 'ARIALUNI.TTF') }];
      }
      break;
    }
    case 'linux':
      for (const dir of [
        '/usr/share/fonts/opentype/noto',
        '/usr/share/fonts/noto-cjk',
        '/usr/share/fonts/google-noto-sans-cjk',
      ]) {
        yield [
          { path: join(dir, 'NotoSansCJK-Regular.ttc'), faces: ['NotoSansCJKsc-Regular'] },
          { path: join(dir, 'NotoSansCJK-Bold.ttc'), faces: ['NotoSansCJKsc-Bold'], optional: true },
        ];
      }
      yield [{ path: '/usr/share/fonts/noto-cjk-vf/NotoSansCJK-VF.ttc', faces: ['NotoSansCJKsc-Regular'] }];
      break;
  }
}

function postScriptName(table, name) {
  if (table.length < 6) return false;
  const count = table.readUInt16BE(2);
  const storage = table.readUInt16BE(4);
  if (6 + count * 12 > table.length) return false;
  for (let at = 6; at < 6 + count * 12; at += 12) {
    if (table.readUInt16BE(at + 6) !== 6) continue;
    const platform = table.readUInt16BE(at);
    const length = table.readUInt16BE(at + 8);
    const start = storage + table.readUInt16BE(at + 10);
    if (start + length > table.length) continue;
    const text = table.subarray(start, start + length);
    if (platform === 1 && text.toString('ascii') === name) return true;
    if ((platform === 0 || platform === 3) && length % 2 === 0 &&
        Buffer.from(text).swap16().toString('utf16le') === name) return true;
  }
  return false;
}

async function readAt(file, start, buffer) {
  for (let offset = 0; offset < buffer.length;) {
    const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, start + offset);
    if (!bytesRead) return null;
    offset += bytesRead;
  }
  return buffer;
}

function isSfntTag(header) {
  const tag = header.toString('ascii', 0, 4);
  return tag === 'OTTO' || tag === 'true' || header.readUInt32BE(0) === 0x00010000;
}

async function readFaceAt(file, length, start) {
  if (start + 12 > length) return null;
  const faceHeader = await readAt(file, start, Buffer.alloc(12));
  if (!faceHeader || !isSfntTag(faceHeader)) return null;
  const count = faceHeader.readUInt16BE(4);
  const end = start + 12 + count * 16;
  if (count === 0 || count > 256 || end > length) return null;
  const records = await readAt(file, start + 12, Buffer.alloc(count * 16));
  if (!records) return null;
  const tables = [];
  for (let at = 0; at < records.length; at += 16) {
    const offset = records.readUInt32BE(at + 8);
    const size = records.readUInt32BE(at + 12);
    if (offset + size > length) return null;
    tables.push({ at, offset, size });
  }
  return { faceHeader, records, tables };
}

async function extractSourceFaces(file, length, sourceIndex, targetNames) {
  const header = await readAt(file, 0, Buffer.alloc(12));
  if (!header) return null;
  const isCollection = header.toString('ascii', 0, 4) === 'ttcf';
  let offsets;
  if (isCollection) {
    const faces = header.readUInt32BE(8);
    if (faces === 0 || faces > 256 || 12 + faces * 4 > length) return null;
    const raw = await readAt(file, 12, Buffer.alloc(faces * 4));
    if (!raw) return null;
    offsets = Array.from({ length: faces }, (_, i) => raw.readUInt32BE(i * 4));
  } else if (isSfntTag(header)) {
    offsets = [0];
  } else {
    return null;
  }

  const wanted = targetNames?.length ? new Set(targetNames) : null;
  const selected = [];
  let firstFace = null;
  for (const start of offsets) {
    if (wanted && wanted.size === 0) break;
    const parsed = await readFaceAt(file, length, start);
    if (!parsed) return null;
    const entry = { ...parsed, file, sourceIndex };
    if (!firstFace) firstFace = entry;
    if (!wanted) {
      selected.push(entry);
      continue;
    }
    const names = parsed.tables.find(({ at }) => parsed.records.toString('ascii', at, at + 4) === 'name');
    if (!names || names.size > FONT_LIMIT) continue;
    const namesTable = await readAt(file, names.offset, Buffer.alloc(names.size));
    if (!namesTable) continue;
    const matched = targetNames.find((name) => wanted.has(name) && postScriptName(namesTable, name));
    if (!matched) continue;
    wanted.delete(matched);
    selected.push(entry);
  }
  if (!selected.length && firstFace) selected.push(firstFace);
  return selected.length ? selected : null;
}

async function packFacesToTtc(selected) {
  const padded = size => Math.ceil(size / 4) * 4;
  let headerOffset = 12 + selected.length * 4;
  const faceStarts = [];
  for (const entry of selected) {
    faceStarts.push(headerOffset);
    headerOffset += 12 + entry.records.length;
  }
  let dataOffset = headerOffset;
  const tableOffsets = new Map();
  const uniqueTables = [];
  for (const entry of selected) {
    for (const table of entry.tables) {
      const key = `${entry.sourceIndex}:${table.offset}:${table.size}`;
      if (!tableOffsets.has(key)) {
        tableOffsets.set(key, dataOffset);
        uniqueTables.push({ file: entry.file, offset: table.offset, size: table.size, dest: dataOffset });
        dataOffset += padded(table.size);
      }
    }
  }
  if (dataOffset > FONT_LIMIT) return null;
  const result = Buffer.alloc(dataOffset);
  result.write('ttcf');
  result.writeUInt32BE(0x00010000, 4);
  result.writeUInt32BE(selected.length, 8);
  for (let i = 0; i < faceStarts.length; i++) {
    result.writeUInt32BE(faceStarts[i], 12 + i * 4);
  }
  for (let i = 0; i < selected.length; i++) {
    const entry = selected[i];
    const start = faceStarts[i];
    entry.faceHeader.copy(result, start);
    entry.records.copy(result, start + 12);
    for (const table of entry.tables) {
      const dest = tableOffsets.get(`${entry.sourceIndex}:${table.offset}:${table.size}`);
      result.writeUInt32BE(dest, start + 12 + table.at + 8);
    }
  }
  for (const table of uniqueTables) {
    if (!await readAt(table.file, table.offset, result.subarray(table.dest, table.dest + table.size))) return null;
  }
  return result;
}

function cacheKey(resolvedSources) {
  const hash = createHash('sha256');
  for (const source of resolvedSources) {
    hash.update(`${source.path}|${source.info.size}|${source.info.mtimeMs}|${(source.faces ?? []).join(',')}\n`);
  }
  return `fallback-${hash.digest('hex').slice(0, 24)}.ttc`;
}

export async function packFontSources(sources, { useCache = true } = {}) {
  const resolved = [];
  for (const source of sources) {
    const limit = source.faces ? COLLECTION_LIMIT : FONT_LIMIT;
    try {
      const info = await lstat(source.path);
      if (!info.isFile() || info.size <= 0 || info.size > limit) {
        if (source.optional) continue;
        return null;
      }
      resolved.push({ ...source, info });
    } catch (error) {
      if (!unavailable.has(error.code)) throw error;
      if (source.optional) continue;
      return null;
    }
  }
  if (!resolved.length) return null;
  // Single untouched font file: stream directly without copying.
  if (resolved.length === 1 && !resolved[0].faces) return { path: resolved[0].path };

  let cachePath = null;
  if (useCache) {
    try {
      const directory = await privateTempDir();
      cachePath = join(directory, cacheKey(resolved));
      const cached = await lstat(cachePath).catch(() => null);
      if (cached?.isFile() && cached.size > 0 && cached.size <= FONT_LIMIT) {
        return { path: cachePath };
      }
      await pruneExpired(directory, CACHE_NAME, CACHE_TTL_MS);
    } catch {
      cachePath = null;
    }
  }

  const handles = [];
  try {
    const perSource = [];
    for (let i = 0; i < resolved.length; i++) {
      const file = await open(resolved[i].path, 'r');
      handles.push(file);
      const faces = await extractSourceFaces(file, resolved[i].info.size, i, resolved[i].faces);
      if (faces) {
        perSource.push(faces);
      } else if (!resolved[i].optional) {
        return null;
      }
    }
    if (!perSource.length) return null;
    // Try packing all selected faces (regular + bold); if combined size exceeds 64 MiB, fall back to primary only.
    let bytes = await packFacesToTtc(perSource.flat());
    if (!bytes && perSource.length > 1) {
      bytes = await packFacesToTtc(perSource[0]);
    }
    if (!bytes) return null;

    if (cachePath) {
      const temporary = `${cachePath}.${randomUUID()}.tmp`;
      try {
        const dest = await open(temporary, 'wx', 0o600);
        try {
          await dest.writeFile(bytes);
        } finally {
          await dest.close();
        }
        await rename(temporary, cachePath);
        return { path: cachePath };
      } catch {
        await unlink(temporary).catch(() => {});
      }
    }
    return { bytes };
  } finally {
    await Promise.all(handles.map((file) => file.close().catch(() => {})));
  }
}

export async function findFallbackFont() {
  for await (const sources of candidates()) {
    const packed = await packFontSources(sources);
    if (packed) return packed;
  }
  return null;
}
