import { isUtf8 } from 'node:buffer';
import { randomBytes, randomUUID } from 'node:crypto';
import { constants as fsFlags } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';

import { privateTempDir } from '../temp.mjs';

export const HOST = '127.0.0.1';
export const PACKAGE_LIMIT = 300 * 1024 * 1024;
export const JSON_LIMIT = 16 * 1024 * 1024;
export const BROWSER_TIMEOUT = 30_000;
export const BATCH_TIMEOUT = 120_000;
export const MAX_BATCH_STEPS = 100;
export const MAX_RENDER_SLIDES = 100;
export const MAX_LOG_ENTRIES = 500;
export const LOG_FILE_LIMIT = 512 * 1024;
export const LOG_LEVELS = new Set(['info', 'warn', 'error']);
export const READ_FLAGS = fsFlags.O_RDONLY | (fsFlags.O_NONBLOCK ?? 0) | (fsFlags.O_NOFOLLOW ?? 0);
export const ACTIONS = new Set(['status', 'help', 'exec', 'batch', 'export', 'render', 'stop']);

const LOCATOR_LIMIT = 2048;

export class EditorError extends Error {
  constructor(status, message, code = -1, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const invalidInput = (message) => new EditorError('invalid_input', message, -2);
export const ok = (data) => ({ code: 0, msg: 'OK', data });
export const failure = (error) => ({
  code: error.code,
  msg: error.message,
  data: { status: error.status, ...(error.details ?? {}) },
});
export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const newId = () => randomUUID().replaceAll('-', '');
export const newToken = () => randomBytes(32).toString('base64url');
const isToken = (value) => typeof value === 'string' && value.length === 43 && !/[^A-Za-z0-9_-]/.test(value);
export const sessionUrl = (config) => `http://${HOST}:${config.port}/#session=${config.browser}`;

export function requireId(value) {
  if (typeof value !== 'string' || value.length !== 32 || /[^a-f0-9]/.test(value)) {
    throw invalidInput('Invalid editor session or browser ID');
  }
  return value;
}

export async function sessionRoot() {
  try {
    return await privateTempDir('editor-sessions');
  } catch {
    throw new EditorError('unavailable', 'Editor session directory must be a private regular directory');
  }
}

export const batchTimeout = (count) => Math.min(BATCH_TIMEOUT, Math.max(BROWSER_TIMEOUT, count * 5_000));
export const renderTimeout = (slides) => (
  slides ? Math.min(BATCH_TIMEOUT, Math.max(BROWSER_TIMEOUT, slides.length * 10_000)) : BATCH_TIMEOUT
);
export const isRenderScale = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0.25 && value <= 4;

export function normalizeBatchSteps(steps) {
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_BATCH_STEPS) {
    throw invalidInput(`Batch input must be a non-empty JSON array of at most ${MAX_BATCH_STEPS} steps`);
  }
  return steps.map((step, index) => {
    if (!isObject(step) || typeof step.command !== 'string' || !step.command.trim()) {
      throw invalidInput(`Batch step ${index} must be an object with a non-empty string command`);
    }
    if (step.args !== undefined && !isObject(step.args)) {
      throw invalidInput(`Batch step ${index} args must be a JSON object`);
    }
    return { command: step.command.trim(), args: step.args ?? {} };
  });
}

export async function readLocator(directory) {
  const path = join(directory, 'server.json');
  try {
    if (!(await lstat(directory)).isDirectory()) return null;
    const info = await lstat(path);
    if (!info.isFile() || info.size > LOCATOR_LIMIT) return null;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
  const file = await open(path, READ_FLAGS);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > LOCATOR_LIMIT) return null;
    const bytes = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== bytes.length || !isUtf8(bytes)) throw new Error('Invalid editor locator');
    const config = JSON.parse(bytes.toString('utf8'));
    if (!Number.isInteger(config?.port) || config.port < 1 || config.port > 65535 ||
      !isToken(config.browser) || !isToken(config.control)) {
      throw new Error('Invalid editor locator');
    }
    return config;
  } finally {
    await file.close();
  }
}

export async function readJson(stream, length, limit) {
  if (!Number.isInteger(length) || length <= 0 || length > limit) throw new Error('Invalid body length');
  const chunks = [];
  let used = 0;
  for await (const chunk of stream) {
    used += chunk.length;
    if (used > length) throw new Error('Invalid body length');
    chunks.push(chunk);
  }
  if (used !== length) throw new Error('Incomplete body');
  const body = Buffer.concat(chunks, used);
  if (!isUtf8(body)) throw new Error('Invalid UTF-8');
  const value = JSON.parse(body.toString('utf8'));
  if (!isObject(value)) throw new Error('Invalid body');
  return value;
}
