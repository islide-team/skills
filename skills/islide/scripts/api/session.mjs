import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { Failure, Interrupted, isHttpsUrl } from '../https.mjs';
import { privateTempDir, pruneExpired } from '../temp.mjs';
import { InvalidInput } from './client.mjs';

const SESSIONS = '/agent/sessions';
const SESSION_ID = /^[a-fA-F0-9]{64}$/;
const DESIGN_LIMIT = 16 * 1024 * 1024;
const SOURCE_LIMIT = 300 * 1024 * 1024;
const SOURCE_DOWNLOAD_MS = 600_000;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_NAME = /^[a-f0-9]{24}-[a-zA-Z0-9._-]{1,100}\.(?:pptx|md)$/;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function isSessionId(value) {
  return typeof value === 'string' && SESSION_ID.test(value);
}

function sessionPath(id) {
  if (!isSessionId(id)) throw new InvalidInput('Expected a 64-character hexadecimal session ID');
  return `${SESSIONS}/${id}`;
}

export function sessionOperations(id) {
  const path = sessionPath(id);
  return {
    status: (api, deadline) => api.get(path, { deadline }),
    cancel: api => api.post(`${path}/cancel`, {}),
    fetch: api => fetchSession(api, path),
  };
}

export async function createSession(api, { content_id, query }) {
  const result = await api.post(SESSIONS, {
    ...(content_id ? { content_id } : {}),
    ...(query ? { query } : {}),
  });
  if (result.code === 0 && (!isSessionId(result.data?.session_id) || !isHttpsUrl(result.data?.select_url))) {
    throw new Failure('API response is missing a valid session ID or selection URL');
  }
  return result;
}

async function cacheDirectory() {
  try {
    const directory = await privateTempDir();
    await pruneExpired(directory, CACHE_NAME, CACHE_TTL_MS);
    return directory;
  } catch {
    throw new Failure('Session cache directory is unavailable or not private');
  }
}

function cacheName(url, extension, fallback) {
  const asset = new URL(url);
  // The service versions assets by path; signed query parameters can change.
  const digest = createHash('sha256').update(asset.origin + asset.pathname).digest('hex').slice(0, 24);
  const leaf = asset.pathname.split('/').at(-1).replace(/(?:%[a-fA-F0-9]{2})+/g,
    (bytes) => Buffer.from(bytes.replaceAll('%', ''), 'hex').toString('utf8'));
  const stem = leaf.replace(new RegExp(`\\.${extension}$`, 'i'), '');
  const name = stem.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 100).replace(/^[._-]+|[._-]+$/g, '') || fallback;
  return `${digest}-${name}.${extension}`;
}

async function downloadSource(api, url, directory) {
  if (!isHttpsUrl(url)) throw new Failure('Source URL must use HTTPS without credentials');
  let staged;
  try {
    const path = join(directory, cacheName(url, 'pptx', 'source'));
    try {
      const info = await lstat(path);
      if (info.isFile() && info.size <= SOURCE_LIMIT) return path;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    const temporary = join(directory, `.download-${randomUUID()}`);
    const destination = await open(temporary, 'wx', 0o600);
    staged = temporary;
    let response;
    try {
      response = await api.downloadAsset(url, destination, {
        limit: SOURCE_LIMIT,
        deadline: performance.now() + SOURCE_DOWNLOAD_MS,
      });
    } finally {
      await destination.close();
    }
    if (response.status !== 200) throw new Failure(`Source download returned HTTP ${response.status}`);
    await rename(staged, path);
    staged = undefined;
    return path;
  } catch (error) {
    if (error instanceof Failure) throw error;
    throw new Failure('Unable to save the source file');
  } finally {
    if (staged) await unlink(staged).catch(() => {});
  }
}

async function saveDesignCache(url, text, directory) {
  let staged;
  try {
    const path = join(directory, cacheName(url, 'md', 'design'));
    const temporary = join(directory, `.download-${randomUUID()}`);
    const destination = await open(temporary, 'wx', 0o600);
    staged = temporary;
    try {
      await destination.writeFile(text, 'utf8');
    } finally {
      await destination.close();
    }
    await rename(staged, path);
    staged = undefined;
    return path;
  } catch (error) {
    if (error instanceof Failure) throw error;
    throw new Failure('Unable to save the design file');
  } finally {
    if (staged) await unlink(staged).catch(() => {});
  }
}

async function downloadDesign(api, url, directory) {
  const response = await api.readAsset(url, { limit: DESIGN_LIMIT });
  if (response.status !== 200) throw new Failure(`Design download returned HTTP ${response.status}`);
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type === 'text/html' || type === 'application/xhtml+xml') {
    throw new Failure('Design download returned HTML instead of Markdown');
  }
  let text;
  try {
    text = utf8.decode(response.body);
  } catch {
    throw new Failure('Design is not valid UTF-8');
  }
  const stripped = text.replace(/^[\p{White_Space}\u001c-\u001f\ufeff]+/u, '');
  if (!stripped || /^<(?:html|!doctype html)/i.test(stripped)) {
    throw new Failure('Design download returned empty or HTML content');
  }
  return saveDesignCache(url, text, directory);
}

async function fetchSession(api, path) {
  const result = await api.get(`${path}/data`);
  if (result.code !== 0) return result;
  const directory = await cacheDirectory();
  const designFile = await downloadDesign(api, result.data?.design_md_url, directory);
  const data = result.data;
  delete data.design_md_url;
  data.design_md_file = designFile;
  if (Object.hasOwn(data, 'reference_images')) {
    if (!Object.hasOwn(data, 'source_preview_images')) data.source_preview_images = data.reference_images;
    delete data.reference_images;
  }
  const url = data.file_url;
  delete data.file_url;
  if (url !== undefined && url !== null && url !== '') {
    try {
      data.file = await downloadSource(api, url, directory);
    } catch (error) {
      if (!(error instanceof Failure) || error instanceof Interrupted) throw error;
      data.file = null;
    }
  }
  return result;
}
