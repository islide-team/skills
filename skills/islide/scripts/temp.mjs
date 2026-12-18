import { lstat, mkdir, readdir, realpath, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function ensurePrivateDir(directory, uid) {
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const info = await lstat(directory);
  if (!info.isDirectory() || await realpath(directory) !== directory) {
    throw new Error('Private temporary path must be a regular directory');
  }
  if (uid !== undefined && (info.uid !== uid || (info.mode & 0o077) !== 0)) {
    throw new Error('Private temporary directory must not be accessible to other users');
  }
}

// Returns <system temp>/iSlide-<uid>[/...segments], creating each level as a private directory.
export async function privateTempDir(...segments) {
  const uid = process.geteuid?.();
  let directory = join(await realpath(tmpdir()), uid === undefined ? 'iSlide' : `iSlide-${uid}`);
  await ensurePrivateDir(directory, uid);
  for (const segment of segments) {
    directory = join(directory, segment);
    await ensurePrivateDir(directory, uid);
  }
  return directory;
}

export async function pruneExpired(directory, pattern, ttlMs) {
  const cutoff = Date.now() - ttlMs;
  for (const entry of await readdir(directory).catch(() => [])) {
    if (!pattern.test(entry)) continue;
    const path = join(directory, entry);
    try {
      const info = await lstat(path);
      if (info.isFile() && info.mtimeMs < cutoff) await unlink(path);
    } catch {
      // Concurrent runs may already have removed the file.
    }
  }
}
