import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { downloadAsset, Failure, isHttpsUrl } from '../https.mjs';
import { entryBytes, listZip } from './zip.mjs';

const DEFAULT_MAX_ARCHIVE = 96 * 1024 * 1024;
const DEFAULT_MAX_EXPANDED = 256 * 1024 * 1024;
const CACHE_ENTRY = /^(\d+\.\d+\.\d+)-[a-f0-9]{64}$/;
export const DEPENDENCIES_ROOT = join(import.meta.dirname, '../../assets/editor/dependencies');

export async function assetFile(directory, name) {
  try {
    const path = await realpath(resolve(directory, name));
    const rel = relative(directory, path);
    if (rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) && (await stat(path)).isFile()) {
      return path;
    }
  } catch {
    // Missing or inaccessible assets are not served.
  }
  return null;
}

export function resolveMirrorUrl(official, mirror) {
  if (!mirror) return official;
  if (!isHttpsUrl(mirror) || /[?#]/.test(mirror)) {
    throw new Failure('GITHUB_MIRROR must be an HTTPS URL prefix without credentials, query, or fragment');
  }
  return `${mirror.replace(/\/+$/, '')}/${official}`;
}

async function usable(directory, probe) {
  try {
    const path = await realpath(directory);
    if (await probe(path)) return path;
  } catch {
    // Unreadable installations are not selected.
  }
  return null;
}

async function readCurrent(root, probe) {
  try {
    const path = join(root, 'current');
    const info = await lstat(path);
    if (info.isFile() && info.size < 128) {
      const name = (await readFile(path, 'utf8')).trim();
      const version = CACHE_ENTRY.exec(name)?.[1];
      if (version) {
        const directory = await usable(join(root, name), probe);
        if (directory) return { version, path: directory };
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return null;
}

export async function installedAssets(root, probe) {
  return (await readCurrent(root, probe)) ?? { version: null, path: await usable(root, probe) };
}

function destination(staging, prefix, name, mode) {
  const directory = name.endsWith('/');
  const type = mode & 0o170000;
  if (type && type !== (directory ? 0o040000 : 0o100000)) {
    throw new Failure('Unsupported file in the Web ZIP');
  }
  let inner = name;
  if (prefix) {
    if (!name.startsWith(`${prefix}/`)) throw new Failure('Unsupported file in the Web ZIP');
    inner = name.slice(prefix.length + 1);
  }
  const segments = inner.replace(/\/$/, '').split('/');
  if (directory && segments.length === 1 && !segments[0]) return staging;
  if (segments.some((part) => !/^[a-z0-9._-]+$/i.test(part) || part.endsWith('.') ||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) {
    throw new Failure('Unsupported path in the Web ZIP');
  }
  return join(staging, ...segments);
}

async function extractZip(archive, staging, prefix, maxExpanded, signal) {
  const file = await open(archive, 'r');
  try {
    for (const entry of await listZip(file, (await file.stat()).size, maxExpanded)) {
      signal?.throwIfAborted();
      const path = destination(staging, prefix, entry.name, entry.mode);
      if (entry.name.endsWith('/')) {
        if (entry.length !== 0) throw new Failure('Invalid directory in the Web ZIP');
        await mkdir(path, { recursive: true });
      } else {
        await mkdir(dirname(path), { recursive: true });
        await pipeline(entryBytes(file, entry), createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
      }
    }
  } finally {
    await file.close();
  }
}

export async function installZipAssets({
  root,
  probe,
  fetchRelease,
  maxArchive = DEFAULT_MAX_ARCHIVE,
  maxExpanded = DEFAULT_MAX_EXPANDED,
  signal,
  update = false,
}) {
  if (!update) {
    const existing = await installedAssets(root, probe);
    if (existing.path) return existing;
  }
  const release = await fetchRelease(signal);
  const name = `${release.version}-${release.digest}`;
  const target = join(root, name);
  await mkdir(root, { mode: 0o700, recursive: true });
  if (!(await lstat(root)).isDirectory()) throw new Failure('Editor asset directory is not a regular directory');
  const temporary = await mkdtemp(join(root, '.install-'));
  try {
    if (!await usable(target, probe)) {
      const archive = join(temporary, 'editor.zip');
      const hash = createHash('sha256');
      const file = await open(archive, 'wx', 0o600);
      try {
        const response = await downloadAsset(release.url, file, {
          onChunk: (chunk) => hash.update(chunk),
          limit: maxArchive,
          deadline: performance.now() + 180_000,
          signal,
        });
        if (response.status !== 200) throw new Failure(`Web ZIP download returned HTTP ${response.status}`);
      } finally {
        await file.close();
      }
      if (hash.digest('hex') !== release.digest) throw new Failure('Web ZIP SHA-256 does not match the official release');
      const staging = join(temporary, 'assets');
      await mkdir(staging);
      await extractZip(archive, staging, release.prefix ?? '', maxExpanded, signal);
      if (!await usable(staging, probe)) throw new Failure('The Web ZIP does not contain a compatible editor build');
      try {
        await rename(staging, target);
      } catch (error) {
        if (!await usable(target, probe)) throw error;
      }
    }
    const marker = join(temporary, 'current');
    await writeFile(marker, `${name}\n`, { flag: 'wx', mode: 0o600, signal });
    await rename(marker, join(root, 'current'));
    return { version: release.version, path: target };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
