import { isUtf8 } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, realpath, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { basename, extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import {
  ACTIONS, batchTimeout, BROWSER_TIMEOUT, EditorError, failure, HOST, invalidInput, isObject, isRenderScale,
  JSON_LIMIT, LOG_FILE_LIMIT, LOG_LEVELS, MAX_LOG_ENTRIES, MAX_RENDER_SLIDES, newId, normalizeBatchSteps,
  ok, PACKAGE_LIMIT, READ_FLAGS, readJson, readLocator, renderTimeout, requireId, sessionRoot, sessionUrl,
} from '../editor/protocol.mjs';
import { Failure } from '../https.mjs';

const SERVER_SCRIPT = fileURLToPath(new URL('../editor/server.mjs', import.meta.url));
const STARTUP_TIMEOUT_MS = 6_000;
// The CLI waits a little longer than the server so the server's own timeout is reported.
const CONTROL_MARGIN_MS = 15_000;
const CONTROL_TIMEOUT_MS = BROWSER_TIMEOUT + CONTROL_MARGIN_MS;
const LIST_TIMEOUT_MS = 3_000;

const invalidPptx = () => invalidInput('Expected a readable, non-empty .pptx file no larger than 300 MiB');

async function readStdinText(limit) {
  const chunks = [];
  let used = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    used += bytes.length;
    if (used > limit) throw invalidInput('Standard input exceeds the allowed JSON size');
    chunks.push(bytes);
  }
  const body = Buffer.concat(chunks, used);
  if (!isUtf8(body)) throw invalidInput('Standard input must be valid UTF-8 JSON');
  return body.toString('utf8');
}

async function readJsonFileText(path, limit) {
  let file;
  try {
    file = await open(resolve(path), READ_FLAGS);
    const info = await file.stat();
    if (!info.isFile() || info.size <= 0 || info.size > limit) {
      throw invalidInput('--file must be a readable, non-empty JSON file');
    }
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== bytes.length || !isUtf8(bytes)) {
      throw invalidInput('--file must contain valid UTF-8 JSON');
    }
    return bytes.toString('utf8');
  } catch (error) {
    if (error instanceof EditorError) throw error;
    throw invalidInput('--file must be a readable, non-empty JSON file');
  } finally {
    await file?.close().catch(() => {});
  }
}

async function parseExecParameters(raw) {
  if (raw === undefined) return {};
  const source = raw === '-' ? await readStdinText(JSON_LIMIT) : raw;
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw invalidInput('--args must be valid JSON');
  }
  if (!isObject(parsed)) throw invalidInput('--args must be a JSON object');
  return parsed;
}

function parseSlidesSpec(raw) {
  if (raw === undefined) return undefined;
  const text = raw.trim();
  if (!text) throw invalidInput('--slides must specify 0-based slide indices or ranges (e.g. 0,2-4)');
  const seen = new Set();
  const slides = [];
  for (const token of text.split(',')) {
    const part = token.trim();
    const match = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!match) throw invalidInput(`Invalid slide selector: ${part}`);
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) {
      throw invalidInput(`Invalid slide range: ${part}`);
    }
    for (let index = start; index <= end; index++) {
      if (!seen.has(index)) {
        if (slides.length >= MAX_RENDER_SLIDES) {
          throw invalidInput(`--slides cannot request more than ${MAX_RENDER_SLIDES} slides at once`);
        }
        seen.add(index);
        slides.push(index);
      }
    }
  }
  return slides;
}

function parseRenderScale(raw) {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!isRenderScale(value)) {
    throw invalidInput('--scale must be a number between 0.25 and 4');
  }
  return value;
}

function parseBatchSteps(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalidInput('Batch input must be valid JSON');
  }
  return normalizeBatchSteps(parsed);
}

async function startEditor(path, { fresh = false, signal } = {}) {
  const source = await realpath(path).catch(() => { throw invalidPptx(); });
  const file = await open(source, READ_FLAGS).catch(() => { throw invalidPptx(); });
  let directory;
  let child;
  let stream;
  try {
    const info = await file.stat();
    if (extname(source).toLowerCase() !== '.pptx' || !info.isFile() || info.size <= 0 || info.size > PACKAGE_LIMIT) {
      throw invalidPptx();
    }
    if (!fresh) {
      const existing = (await listSessions(signal)).sessions.find((session) => session.source === source);
      if (existing) return { ...existing, reused: true };
    }
    const { editorEngine } = await import('../editor/engine.mjs');
    const { path: assets } = await editorEngine.ensureAssets(signal);
    const identifier = newId();
    const candidate = join(await sessionRoot(), identifier);
    await mkdir(candidate, { mode: 0o700 });
    directory = candidate;
    const initial = join(directory, 'initial.pptx');
    stream = file.createReadStream({ start: 0, end: PACKAGE_LIMIT });
    const output = createWriteStream(initial, { flags: 'wx', mode: 0o600 });
    await pipeline(stream, output, { signal });
    if (output.bytesWritten !== info.size) throw invalidPptx();

    const filename = basename(path);
    child = spawn(process.execPath, [SERVER_SCRIPT, '--serve', directory, assets, filename, source], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      cwd: import.meta.dirname,
      env: { ...process.env, NODE_OPTIONS: '' },
    });
    let exited = false;
    child.once('error', () => { exited = true; });
    child.once('exit', () => { exited = true; });
    const deadline = performance.now() + STARTUP_TIMEOUT_MS;
    while (!exited && !signal?.aborted && performance.now() < deadline) {
      const config = await readLocator(directory);
      if (config) {
        child.unref();
        return {
          edit_session_id: identifier,
          filename,
          source,
          status: 'waiting_for_browser',
          url: sessionUrl(config),
          reused: false,
        };
      }
      await delay(50, undefined, { signal }).catch(() => {});
    }
    throw new EditorError('unavailable', 'The Web editing session did not start');
  } catch (error) {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit').catch(() => {});
      child.kill();
      await Promise.race([exited, delay(3_000, undefined, { ref: false })]);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      child.unref();
    }
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  } finally {
    if (!stream) await file.close();
  }
}

async function sendControl(directory, action, parameters, { signal, timeout = CONTROL_TIMEOUT_MS } = {}) {
  const config = await readLocator(directory);
  if (!config) throw new EditorError('not_found', 'Editor session not found or already stopped');
  const requestSignal = signal
    ? AbortSignal.any([AbortSignal.timeout(timeout), signal])
    : AbortSignal.timeout(timeout);
  try {
    const body = Buffer.from(JSON.stringify(parameters));
    const response = await new Promise((done, reject) => {
      const req = request({
        hostname: HOST,
        port: config.port,
        path: `/control/${action}`,
        method: 'POST',
        agent: false,
        signal: requestSignal,
        headers: {
          Authorization: `Bearer ${config.control}`,
          'Content-Type': 'application/json',
          'Content-Length': body.length,
        },
      }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('Editor unavailable'));
          return;
        }
        readJson(res, Number(res.headers['content-length']), JSON_LIMIT).then(done, reject);
      });
      req.once('error', reject);
      req.end(body);
    });
    return action === 'status' ? { ...response, data: { ...response.data, url: sessionUrl(config) } } : response;
  } catch {
    if (signal?.aborted) throw new EditorError('interrupted', 'Operation interrupted');
    throw new EditorError('unavailable', 'Cannot reach the Web editor server; do not restart automatically');
  }
}

async function listSessions(signal) {
  const root = await sessionRoot();
  const names = (await readdir(root)).filter((name) => /^[a-f0-9]{32}$/.test(name)).sort();
  const results = await Promise.all(names.map(async (name) => {
    try {
      return (await sendControl(join(root, name), 'status', {}, { signal, timeout: LIST_TIMEOUT_MS })).data;
    } catch (error) {
      if (error.status === 'unavailable' || error.status === 'not_found') return null;
      throw error;
    }
  }));
  return { sessions: results.filter(Boolean) };
}

async function upgradeEditor(signal) {
  const { editorEngine } = await import('../editor/engine.mjs');
  const before = await editorEngine.installedAssets();
  const installed = await editorEngine.ensureAssets(signal, { update: true });
  return {
    status: before.path && before.path === installed.path ? 'up_to_date' : 'upgraded',
    version: installed.version,
    path: installed.path,
  };
}

async function readSessionLogs(directory, editSessionId, { tail, level } = {}) {
  let limit = 50;
  if (tail !== undefined) {
    const parsed = Number(tail);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LOG_ENTRIES) {
      throw invalidInput(`--tail must be an integer between 1 and ${MAX_LOG_ENTRIES}`);
    }
    limit = parsed;
  }
  if (level !== undefined && !LOG_LEVELS.has(level)) {
    throw invalidInput('--level must be one of: info, warn, error');
  }
  const logPath = join(directory, 'session.log');
  let file;
  let text;
  try {
    file = await open(logPath, READ_FLAGS);
    const info = await file.stat();
    if (!info.isFile()) throw new EditorError('not_found', 'Editor session logs not found');
    const size = Math.min(info.size, LOG_FILE_LIMIT);
    const offsetStart = info.size - size;
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await file.read(bytes, offset, size - offset, offsetStart + offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    text = bytes.subarray(0, offset).toString('utf8');
  } catch (error) {
    if (error instanceof EditorError) throw error;
    if (error?.code === 'ENOENT') throw new EditorError('not_found', 'Editor session logs not found');
    throw new EditorError('unavailable', 'Unable to read editor session logs');
  } finally {
    await file?.close().catch(() => {});
  }
  const entries = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (isObject(parsed) && (!level || parsed.level === level)) entries.push(parsed);
    } catch {
      // Ignore partial line if log was sliced mid-line at LOG_FILE_LIMIT.
    }
  }
  return {
    edit_session_id: editSessionId,
    total: entries.length,
    entries: entries.slice(-limit),
  };
}

export async function dispatchEditor(action, args = {}) {
  try {
    if (action === 'start') return ok(await startEditor(args.path, { fresh: Boolean(args.new), signal: args.signal }));
    if (action === 'upgrade') return ok(await upgradeEditor(args.signal));
    if (action === 'list') return ok(await listSessions(args.signal));
    if (action !== 'log' && !ACTIONS.has(action)) throw invalidInput('Unknown editor action');
    const { edit_session_id, signal, ...rest } = args;
    const directory = join(await sessionRoot(), requireId(edit_session_id));
    if (action === 'log') return ok(await readSessionLogs(directory, edit_session_id, rest));
    // Undefined fields are dropped by JSON serialization in sendControl.
    const out = (path) => (path === undefined ? undefined : resolve(path));
    if (action === 'exec') {
      const parameters = { command: rest.command, args: await parseExecParameters(rest.args), out: out(rest.out) };
      return await sendControl(directory, action, parameters, { signal });
    }
    if (action === 'batch') {
      if (rest.steps !== undefined && rest.file !== undefined) {
        throw invalidInput('Use either --steps or --file, not both');
      }
      let raw;
      if (rest.file !== undefined) {
        raw = rest.file === '-' ? await readStdinText(JSON_LIMIT) : await readJsonFileText(rest.file, JSON_LIMIT);
      } else if (rest.steps !== undefined) {
        raw = rest.steps;
      } else if (!process.stdin.isTTY) {
        raw = await readStdinText(JSON_LIMIT);
      } else {
        throw invalidInput('Provide --steps, --file <PATH|->, or pipe a JSON array via stdin');
      }
      const steps = parseBatchSteps(raw);
      return await sendControl(directory, action, {
        steps,
        continue_on_error: Boolean(rest.continue_on_error),
      }, { signal, timeout: batchTimeout(steps.length) + CONTROL_MARGIN_MS });
    }
    if (action === 'export') {
      return await sendControl(directory, action, { out: out(rest.out) }, { signal });
    }
    if (action === 'render') {
      const slides = parseSlidesSpec(rest.slides);
      const parameters = { slides, scale: parseRenderScale(rest.scale), out_dir: out(rest.out_dir) };
      return await sendControl(directory, action, parameters, { signal, timeout: renderTimeout(slides) + CONTROL_MARGIN_MS });
    }
    return await sendControl(directory, action, rest, { signal });
  } catch (error) {
    return failure(
      error instanceof EditorError ? error
        : error instanceof Failure ? new EditorError('unavailable', error.message)
          : new EditorError('unavailable', 'Unable to complete the Web editor operation'),
    );
  }
}
