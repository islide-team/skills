import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { appendFile, mkdir, open, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { assetFile } from './assets.mjs';
import { editorEngine } from './engine.mjs';
import {
  ACTIONS, BATCH_TIMEOUT, batchTimeout, BROWSER_TIMEOUT, EditorError, failure, HOST, invalidInput, isObject,
  isRenderScale, JSON_LIMIT, LOG_LEVELS, MAX_LOG_ENTRIES, MAX_RENDER_SLIDES, newId, newToken, normalizeBatchSteps,
  ok, PACKAGE_LIMIT, READ_FLAGS, readJson, renderTimeout, requireId,
} from './protocol.mjs';

const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const MAX_SNAPSHOTS = 5;
const SERVER_IDLE_MS = 4 * 60 * 60 * 1000;
const DISCONNECT_AFTER_MS = 2_000;
const BROWSER_MARGIN_MS = 5_000;
const POLL_WAIT_MS = 3_000;
const REQUEST_TIMEOUT_MS = BATCH_TIMEOUT + 30_000;
const WEB_ASSETS = join(import.meta.dirname, '../../assets/editor');
// Engine assets live in a versioned, digest-named directory and never change while a session runs.
const IMMUTABLE = { 'Cache-Control': 'private, max-age=31536000, immutable' };

const now = () => performance.now();

function sanitizeExtension(value) {
  const clean = typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  return clean && clean.length <= 10 ? clean : 'bin';
}

function formatSnapshotName(existingNames) {
  const d = new Date();
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`;
  let name = `snapshot-${stamp}.pptx`;
  for (let seq = 1; existingNames.has(name); seq++) {
    name = `snapshot-${stamp}-${pad(seq)}.pptx`;
  }
  return name;
}

class EditorSession {
  browser = newToken();
  control = newToken();
  client = null;
  seen = 0;
  activity = now();
  job = null;
  poll = null;
  font = null;
  entry = null;
  snapshots = [];
  logEntries = [];
  logWrites = Promise.resolve();
  dirty = false;
  closed = false;

  constructor(backend, directory, assets, filename, source) {
    this.backend = backend;
    this.directory = directory;
    this.assets = assets;
    this.filename = filename;
    this.source = source;
  }

  get hasSnapshot() {
    return this.snapshots.length > 0;
  }

  recordLog(source, level, event, detail) {
    const safeLevel = LOG_LEVELS.has(level) ? level : 'info';
    const entry = {
      ts: new Date().toISOString(),
      source,
      level: safeLevel,
      event: String(event).slice(0, 64),
      ...(detail !== undefined ? { detail } : {}),
    };
    const line = `${JSON.stringify(entry)}\n`;
    const logPath = join(this.directory, 'session.log');
    this.logEntries.push(line);
    const trimmed = this.logEntries.length > MAX_LOG_ENTRIES;
    if (trimmed) this.logEntries.splice(0, this.logEntries.length - MAX_LOG_ENTRIES);
    const snapshot = trimmed ? this.logEntries.join('') : null;
    this.logWrites = this.logWrites
      .then(() => (snapshot !== null
        ? writeFile(logPath, snapshot, { mode: 0o600 })
        : appendFile(logPath, line, { mode: 0o600 })))
      .catch(() => {});
  }

  latestSnapshotPath() {
    return this.snapshots.at(-1)?.path ?? join(this.directory, 'initial.pptx');
  }

  status() {
    if (!this.client) return 'waiting_for_browser';
    const busy = this.poll !== null || this.job?.sent;
    return busy || now() - this.seen < DISCONNECT_AFTER_MS ? 'ready' : 'browser_disconnected';
  }

  touch() {
    this.activity = now();
  }

  // Any browser request proves the tab is alive.
  markSeen() {
    this.seen = this.activity = now();
  }

  connect(client, { takeover = false } = {}) {
    // A tab that closed or stopped responding frees the session for a new tab;
    // an explicit takeover is allowed when the user confirms switching to this tab.
    const canTakeOver = this.status() === 'browser_disconnected' || takeover;
    if (this.closed || (this.client && this.client !== client && !canTakeOver)) return false;
    const switched = Boolean(this.client && this.client !== client);
    this.client = client;
    if (switched) {
      this.job?.finish();
      this.poll?.();
    }
    this.markSeen();
    this.recordLog('server', 'info', switched ? 'browser.takeover' : 'browser.attached');
    return true;
  }

  leave(client) {
    if (this.client === client) {
      this.client = null;
      this.recordLog('server', 'info', 'browser.left');
    }
  }

  async pollNext(client, res) {
    if (!this.client || this.client !== client) return { status: 409, body: { error: 'wrong_browser' } };
    this.activity = now();
    if (!this.job && !this.poll && !this.closed) {
      const { promise, resolve: wake } = Promise.withResolvers();
      this.poll = wake;
      const timeout = setTimeout(wake, POLL_WAIT_MS);
      res.once('close', wake);
      try {
        await promise;
      } finally {
        clearTimeout(timeout);
        res.off('close', wake);
        this.poll = null;
        this.seen = now();
      }
    }
    if (res.destroyed) return null;
    if (this.client !== client) return { status: 409, body: { error: 'wrong_browser' } };
    const { job } = this;
    if (this.closed || !job || job.sent) return { status: 200, body: { job: null } };
    job.sent = true;
    return { status: 200, body: { job: job.message } };
  }

  pendingReply(client, jobId) {
    if (this.closed || !this.client || this.client !== client) return null;
    const { job } = this;
    return job?.sent && !job.replied && job.message.id === jobId ? job : null;
  }

  completeJob(client, data) {
    if (this.closed || (this.client && this.client !== client)) return { status: 409, body: { error: 'wrong_browser' } };
    const job = this.pendingReply(client, data.id);
    if (!job) return { status: 409, body: { error: 'stale_job' } };
    if (!Object.hasOwn(data, 'data') && typeof data.error !== 'string') {
      return { status: 400, body: { error: 'invalid_result' } };
    }
    job.replied = true;
    job.finish(data);
    this.markSeen();
    return { status: 200, body: { ok: true } };
  }

  async send(action, parameters, meta = {}, timeoutMs = BROWSER_TIMEOUT) {
    if (this.closed || this.status() !== 'ready') {
      throw new EditorError('browser_needed', 'Open the session link in the Agent browser and keep it connected');
    }
    if (this.job) throw new EditorError('busy', 'Another browser operation is in progress');
    const { promise, resolve: finish } = Promise.withResolvers();
    const job = {
      // The browser gives up slightly earlier so its timeout is the one reported.
      message: { id: newId(), action, ...parameters, timeout_ms: timeoutMs - BROWSER_MARGIN_MS },
      meta,
      sent: false,
      replied: false,
      finish,
    };
    this.job = job;
    this.poll?.();
    const timeout = setTimeout(finish, timeoutMs);
    let result;
    try {
      result = await promise;
    } finally {
      clearTimeout(timeout);
      this.job = null;
    }
    if (!result || this.closed) {
      throw new EditorError('browser_timeout', 'The browser did not confirm the operation; do not retry automatically');
    }
    if (result.error) {
      const status = typeof result.error === 'string' ? result.error : 'editor_error';
      const message = typeof result.message === 'string' && result.message.trim()
        ? result.message.trim()
        : 'The browser could not complete the operation';
      throw new EditorError(status, message);
    }
    return result.data;
  }

  async run(action, args) {
    let data;
    switch (action) {
      case 'status':
        data = {
          status: this.status(),
          filename: this.filename,
          source: this.source,
          has_snapshot: this.hasSnapshot,
          snapshot_count: this.snapshots.length,
          has_unexported_changes: this.dirty,
        };
        break;
      case 'stop':
        if (args.force !== undefined && typeof args.force !== 'boolean') {
          throw invalidInput('--force must be a boolean');
        }
        if (this.dirty && !args.force) {
          throw new EditorError(
            'unexported_changes',
            'Editor session has unexported changes; export first or confirm with the user and pass --force to stop',
          );
        }
        this.stop();
        const latestSnapshot = this.snapshots.at(-1);
        this.recordLog('server', 'info', 'server.stopped', {
          force: Boolean(args.force),
          has_snapshot: this.hasSnapshot,
        });
        data = {
          status: 'stopped',
          ...(latestSnapshot ? { last_snapshot_path: latestSnapshot.path } : {}),
        };
        break;
      case 'export': {
        if (args.out !== undefined && (typeof args.out !== 'string' || !isAbsolute(args.out))) {
          throw invalidInput('--out must be an absolute file path');
        }
        if (this.status() === 'ready') {
          const result = await this.send(
            'exec',
            { command: 'file.saveBytes', args: { format: 'pptx' }, save: true },
            { out: args.out },
          );
          data = { ...result, source: 'live' };
          break;
        }
        const sourcePath = this.latestSnapshotPath();
        const targetPath = args.out ?? join(this.directory, `output-${newId()}.pptx`);
        let sourceFile;
        let sourceStream;
        let targetFile;
        let targetStream;
        let created = false;
        try {
          sourceFile = await open(sourcePath, READ_FLAGS);
          const info = await sourceFile.stat();
          if (!info.isFile() || info.size <= 0 || info.size > PACKAGE_LIMIT) {
            throw new EditorError('save_failed', 'Unable to read the presentation snapshot for export');
          }
          if (args.out) await mkdir(dirname(targetPath), { recursive: true });
          targetFile = await open(targetPath, 'wx', 0o600);
          created = true;
          sourceStream = sourceFile.createReadStream();
          targetStream = targetFile.createWriteStream();
          await pipeline(sourceStream, targetStream);
          if (targetStream.bytesWritten !== info.size) {
            throw new EditorError('save_failed', 'The exported presentation could not be saved completely');
          }
          this.dirty = false;
          data = {
            format: 'pptx',
            path: targetPath,
            size_bytes: targetStream.bytesWritten,
            source: this.hasSnapshot ? 'snapshot' : 'initial',
          };
        } catch (error) {
          if (created) await rm(targetPath, { force: true }).catch(() => {});
          if (error instanceof EditorError) throw error;
          if (error?.code === 'EEXIST') throw invalidInput(overwriteMessage(targetPath));
          throw new EditorError('save_failed', 'The exported presentation could not be saved completely');
        } finally {
          if (sourceFile && !sourceStream) await sourceFile.close().catch(() => {});
          if (targetFile && !targetStream) await targetFile.close().catch(() => {});
        }
        break;
      }
      case 'help': {
        if (args.filter !== undefined && typeof args.filter !== 'string') {
          throw invalidInput('--filter must be a string');
        }
        if (args.groups !== undefined && typeof args.groups !== 'boolean') {
          throw invalidInput('--groups must be a boolean');
        }
        data = await this.send('help', { filter: args.filter || undefined, groups: args.groups || undefined });
        break;
      }
      case 'render': {
        let slides;
        if (args.slides !== undefined) {
          if (!Array.isArray(args.slides) || args.slides.length === 0 || args.slides.length > MAX_RENDER_SLIDES) {
            throw invalidInput(`--slides must specify between 1 and ${MAX_RENDER_SLIDES} slide indices`);
          }
          if (!args.slides.every((index) => Number.isInteger(index) && index >= 0)) {
            throw invalidInput('Slide indices must be non-negative integers');
          }
          slides = [...new Set(args.slides)];
        }
        if (args.scale !== undefined && !isRenderScale(args.scale)) {
          throw invalidInput('--scale must be a number between 0.25 and 4');
        }
        if (args.out_dir !== undefined && (typeof args.out_dir !== 'string' || !isAbsolute(args.out_dir))) {
          throw invalidInput('--out-dir must be an absolute directory path');
        }
        const outDir = args.out_dir ?? join(this.directory, `render-${newId()}`);
        const meta = { outDir, pages: [] };
        await this.send('render', { slides, scale: args.scale }, meta, renderTimeout(slides));
        data = {
          out_dir: outDir,
          total: meta.pages.length,
          slides: meta.pages,
        };
        break;
      }
      case 'batch': {
        const steps = normalizeBatchSteps(args.steps);
        if (args.continue_on_error !== undefined && typeof args.continue_on_error !== 'boolean') {
          throw invalidInput('--continue-on-error must be a boolean');
        }
        const continueOnError = Boolean(args.continue_on_error);
        const result = await this.send('batch', { steps, continue_on_error: continueOnError }, {}, batchTimeout(steps.length));
        if (result?.failed > 0) {
          const firstFailure = Array.isArray(result.results) ? result.results.find((item) => item && item.ok === false) : null;
          const summary = result.stopped_at !== undefined && firstFailure
            ? `Batch stopped at step ${result.stopped_at} (${firstFailure.command}): ${firstFailure.message}`
            : `Batch completed with ${result.failed} failed step(s)`;
          throw new EditorError('batch_failed', summary, -1, {
            edit_session_id: basename(this.directory),
            ...result,
          });
        }
        data = result;
        break;
      }
      case 'exec': {
        if (typeof args.command !== 'string' || !args.command.trim()) {
          throw invalidInput('Command name must be a non-empty string');
        }
        if (args.args !== undefined && !isObject(args.args)) {
          throw invalidInput('--args must be a JSON object');
        }
        if (args.out !== undefined && (typeof args.out !== 'string' || !isAbsolute(args.out))) {
          throw invalidInput('--out must be an absolute file path');
        }
        const command = args.command.trim();
        const params = args.args ?? {};
        const save = args.out !== undefined;
        const result = await this.send('exec', { command, args: params, save }, { out: args.out });
        data = { command, result };
        break;
      }
    }
    return { ...data, edit_session_id: basename(this.directory) };
  }

  stop() {
    this.closed = true;
    this.job?.finish();
    this.poll?.();
  }
}

function header(req, name) {
  const values = req.headersDistinct[name];
  return values?.length === 1 ? values[0] : values ? '' : undefined;
}

function authorized(req, token) {
  const received = Buffer.from(header(req, 'authorization') ?? '', 'latin1');
  const expected = Buffer.from(`Bearer ${token}`, 'ascii');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

// Returns the declared octet-stream body length, or null when the upload headers are unusable.
function binaryLength(req) {
  const length = Number(header(req, 'content-length'));
  return header(req, 'content-type') === 'application/octet-stream' &&
    Number.isInteger(length) && length > 0 && length <= PACKAGE_LIMIT ? length : null;
}

// Returns the optional X-Editor-Meta object ({} when absent), or null when it is malformed.
function readMeta(req) {
  const raw = header(req, 'x-editor-meta');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(decodeURIComponent(raw));
    return isObject(parsed) ? parsed : {};
  } catch {
    return null;
  }
}

const overwriteMessage = (path) => `Refusing to overwrite existing file: ${path}`;

function createResponder(csp) {
  function writeHeaders(res, status, mime, length, extra) {
    res.writeHead(status, {
      'Content-Type': mime,
      'Content-Length': length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': csp,
      Connection: 'close',
      ...extra,
    });
  }

  return {
    reply(res, status, data, mime = 'application/json') {
      const bytes = Buffer.isBuffer(data) ? data : Buffer.from(mime === 'application/json' ? JSON.stringify(data) : data);
      writeHeaders(res, status, mime, bytes.length);
      res.end(bytes);
    },

    async sendFile(res, path, mime, extra) {
      const file = await open(path, READ_FLAGS);
      let stream;
      try {
        const info = await file.stat();
        if (!info.isFile()) throw new Error('Not a regular file');
        writeHeaders(res, 200, mime, info.size, extra);
        stream = file.createReadStream();
        await pipeline(stream, res);
      } finally {
        if (!stream) await file.close();
      }
    },
  };
}

async function handleGet(req, res, state, respond) {
  const [path, query] = req.url.split(/\?(.*)/s);
  if (path === '/') return respond.sendFile(res, join(WEB_ASSETS, 'index.html'), 'text/html; charset=utf-8');
  if (path === '/bridge.js') return respond.sendFile(res, join(WEB_ASSETS, 'bridge.js'), 'text/javascript; charset=utf-8');
  if (path === '/adapter.js') {
    return respond.sendFile(res, join(WEB_ASSETS, state.backend.adapter), 'text/javascript; charset=utf-8');
  }
  if (path === '/engine.js') {
    const lookup = state.entry ??= state.backend.entryScript(state.assets).catch(() => null);
    const script = await lookup;
    if (!script) {
      if (state.entry === lookup) state.entry = null;
      return respond.reply(res, 404, { error: 'engine_unavailable' });
    }
    return respond.reply(res, 200, script, 'text/javascript; charset=utf-8');
  }
  if (path.startsWith('/web/') || path.startsWith('/fonts/')) {
    const file = path.startsWith('/web/')
      ? await assetFile(state.assets, path.slice(5))
      : await assetFile(join(state.assets, 'fonts'), path.slice(7));
    const mime = file && state.backend.mimeTypes[extname(file).toLowerCase()];
    return mime ? respond.sendFile(res, file, mime, IMMUTABLE) : respond.reply(res, 404, { error: 'not_found' });
  }
  if (path !== '/document' && path !== '/browser/next' && path !== '/font/fallback') {
    return respond.reply(res, 404, { error: 'not_found' });
  }
  if (!authorized(req, state.browser)) return respond.reply(res, 403, { error: 'unauthorized' });
  if (path === '/document') {
    const documentPath = state.latestSnapshotPath();
    return respond.sendFile(res, documentPath, PPTX_MIME, {
      'X-Presentation-Name': encodeURIComponent(state.filename),
      'X-Has-Unexported-Changes': state.dirty ? '1' : '0',
    });
  }
  if (path === '/font/fallback') {
    if (!state.backend.fallbackFont) return respond.reply(res, 404, { error: 'font_unavailable' });
    const lookup = state.font ??= state.backend.fallbackFont().catch(() => null);
    const font = await lookup;
    // Keep a resolved cache path for the session; never pin in-memory font bytes or a failed lookup.
    if (!font?.path && state.font === lookup) state.font = null;
    if (!font) return respond.reply(res, 404, { error: 'font_unavailable' });
    if (font.bytes) return respond.reply(res, 200, font.bytes, 'application/octet-stream');
    return respond.sendFile(res, font.path, 'application/octet-stream');
  }
  const outcome = await state.pollNext(new URLSearchParams(query).get('client'), res);
  if (outcome) respond.reply(res, outcome.status, outcome.body);
}

async function receiveBinary(req, res, state, respond) {
  if (!authorized(req, state.browser)) return respond.reply(res, 403, { error: 'unauthorized' });
  const job = state.pendingReply(header(req, 'x-editor-client'), header(req, 'x-editor-job'));
  if (job?.message.action !== 'exec') return respond.reply(res, 409, { error: 'stale_job' });
  const length = binaryLength(req);
  const extra = readMeta(req);
  if (length === null || extra === null) return respond.reply(res, 400, { error: 'invalid_request' });
  job.replied = true;
  const extension = sanitizeExtension(header(req, 'x-editor-ext'));
  const targetPath = job.meta?.out ?? join(state.directory, `output-${newId()}.${extension}`);
  let created = false;
  try {
    if (job.meta?.out) await mkdir(dirname(targetPath), { recursive: true });
    const file = await open(targetPath, 'wx', 0o600);
    created = true;
    const stream = file.createWriteStream();
    await pipeline(req, stream);
    if (stream.bytesWritten !== length || state.closed || state.job !== job) {
      throw new Error('Incomplete or expired binary output');
    }
    if (extra.format === 'pptx') state.dirty = false;
    job.finish({ data: { ...extra, path: targetPath, size_bytes: stream.bytesWritten } });
  } catch (error) {
    if (created) await rm(targetPath, { force: true }).catch(() => {});
    const message = error?.code === 'EEXIST'
      ? overwriteMessage(targetPath)
      : 'The browser binary output could not be saved completely';
    job.finish({ error: error?.code === 'EEXIST' ? 'invalid_input' : 'save_failed', message });
  }
  if (!res.destroyed) respond.reply(res, 200, { ok: true });
}

async function receiveRenderPage(req, res, state, respond) {
  if (!authorized(req, state.browser)) return respond.reply(res, 403, { error: 'unauthorized' });
  const client = header(req, 'x-editor-client');
  const job = state.pendingReply(client, header(req, 'x-editor-job'));
  if (job?.message.action !== 'render') return respond.reply(res, 409, { error: 'stale_job' });
  const slide = Number(header(req, 'x-editor-slide'));
  const length = binaryLength(req);
  const extra = readMeta(req);
  if (!Number.isInteger(slide) || slide < 0 || length === null || extra === null) {
    return respond.reply(res, 400, { error: 'invalid_request' });
  }
  const targetPath = join(job.meta.outDir, `slide-${slide}.png`);
  let created = false;
  try {
    await mkdir(job.meta.outDir, { recursive: true });
    const file = await open(targetPath, 'wx', 0o600);
    created = true;
    const stream = file.createWriteStream();
    await pipeline(req, stream);
    if (stream.bytesWritten !== length || state.closed || state.job !== job) {
      throw new Error('Incomplete or expired rendered slide');
    }
    job.meta.pages.push({ ...extra, slide, path: targetPath, size_bytes: stream.bytesWritten });
    state.markSeen();
    if (!res.destroyed) respond.reply(res, 200, { ok: true });
  } catch (error) {
    if (created) await rm(targetPath, { force: true }).catch(() => {});
    const status = error?.code === 'EEXIST' ? 409 : 400;
    const code = error?.code === 'EEXIST' ? 'invalid_input' : 'save_failed';
    const message = error?.code === 'EEXIST'
      ? overwriteMessage(targetPath)
      : 'The rendered slide thumbnail could not be saved completely';
    if (!res.destroyed) respond.reply(res, status, { error: code, message });
  }
}

async function receiveSnapshot(req, res, state, respond) {
  if (!authorized(req, state.browser)) return respond.reply(res, 403, { error: 'unauthorized' });
  const client = header(req, 'x-editor-client');
  if (state.closed || !state.client || state.client !== client) {
    return respond.reply(res, 409, { error: 'wrong_browser' });
  }
  const length = binaryLength(req);
  if (length === null) return respond.reply(res, 400, { error: 'invalid_request' });
  const snapshotsDir = join(state.directory, 'snapshots');
  const tempPath = join(snapshotsDir, `snapshot-${newId()}.tmp`);
  let created = false;
  try {
    await mkdir(snapshotsDir, { recursive: true, mode: 0o700 });
    const file = await open(tempPath, 'wx', 0o600);
    created = true;
    const stream = file.createWriteStream();
    await pipeline(req, stream);
    if (stream.bytesWritten !== length || state.closed || state.client !== client) {
      throw new Error('Incomplete or stale snapshot');
    }
    const existingNames = new Set(state.snapshots.map((item) => item.name));
    const name = formatSnapshotName(existingNames);
    const finalPath = join(snapshotsDir, name);
    await rename(tempPath, finalPath);
    created = false;
    state.snapshots.push({ name, path: finalPath, size_bytes: stream.bytesWritten });
    while (state.snapshots.length > MAX_SNAPSHOTS) {
      const oldest = state.snapshots.shift();
      await rm(oldest.path, { force: true }).catch(() => {});
    }
    state.dirty = true;
    state.markSeen();
    state.recordLog('server', 'info', 'snapshot.saved', { count: state.snapshots.length, size_bytes: stream.bytesWritten });
    if (!res.destroyed) respond.reply(res, 200, { ok: true });
  } catch {
    if (created) await rm(tempPath, { force: true }).catch(() => {});
    if (!res.destroyed) respond.reply(res, state.closed || state.client !== client ? 409 : 400, { error: 'snapshot_failed' });
  }
}

async function handleControl(req, res, state, action, shutdown, respond) {
  if (!authorized(req, state.control)) return respond.reply(res, 403, { error: 'unauthorized' });
  let data;
  try {
    data = await readJson(req, Number(header(req, 'content-length')), JSON_LIMIT);
  } catch {
    return respond.reply(res, 400, { error: 'invalid_request' });
  }
  if (action !== 'status') state.touch();
  let response;
  try {
    response = ok(await state.run(action, data));
  } catch (error) {
    response = failure(
      error instanceof EditorError ? error : new EditorError('unavailable', 'The editor operation could not be completed'),
    );
  }
  if (action === 'stop' && response.code === 0) await shutdown();
  return respond.reply(res, 200, response);
}

async function handleBrowserPost(req, res, state, path, respond) {
  if (!authorized(req, state.browser)) return respond.reply(res, 403, { error: 'unauthorized' });
  let data;
  try {
    data = await readJson(req, Number(header(req, 'content-length')), JSON_LIMIT);
  } catch {
    return respond.reply(res, 400, { error: 'invalid_request' });
  }
  let client;
  try {
    client = requireId(data.client);
  } catch {
    return respond.reply(res, 400, { error: 'invalid_browser' });
  }
  if (path === '/browser/leave') {
    state.leave(client);
    return respond.reply(res, 200, { ok: true });
  }
  if (path === '/browser/log') {
    if (state.closed || (state.client && state.client !== client)) {
      return respond.reply(res, 409, { error: 'wrong_browser' });
    }
    if (typeof data.event !== 'string' || !data.event.trim() || data.event.length > 64) {
      return respond.reply(res, 400, { error: 'invalid_request' });
    }
    const level = data.level === undefined ? 'info' : data.level;
    if (!LOG_LEVELS.has(level)) return respond.reply(res, 400, { error: 'invalid_request' });
    let detail;
    if (data.detail !== undefined) {
      const encoded = JSON.stringify(data.detail);
      if (encoded === undefined || encoded.length > 2048) {
        return respond.reply(res, 400, { error: 'invalid_request' });
      }
      detail = data.detail;
    }
    state.recordLog('browser', level, data.event.trim(), detail);
    return respond.reply(res, 200, { ok: true });
  }
  if (path === '/browser/dirty') {
    if (state.closed || !state.client || state.client !== client) {
      return respond.reply(res, 409, { error: 'wrong_browser' });
    }
    if (typeof data.dirty !== 'boolean') return respond.reply(res, 400, { error: 'invalid_request' });
    state.dirty = data.dirty;
    state.markSeen();
    return respond.reply(res, 200, { ok: true });
  }
  if (path === '/browser/ready') {
    const okConnect = state.connect(client, { takeover: data.takeover === true });
    return respond.reply(res, okConnect ? 200 : 409, okConnect ? { ok: true } : { error: 'wrong_browser' });
  }
  const outcome = state.completeJob(client, data);
  return respond.reply(res, outcome.status, outcome.body);
}

async function handle(req, res, state, host, shutdown, respond) {
  if (header(req, 'host') !== host || (header(req, 'origin') ?? `http://${host}`) !== `http://${host}` ||
    !req.url.startsWith('/') || req.url.startsWith('//')) {
    return respond.reply(res, 403, { error: 'origin' });
  }
  if (req.method === 'GET') return handleGet(req, res, state, respond);
  if (req.method !== 'POST') return respond.reply(res, 501, { error: 'not_implemented' });
  const path = req.url;
  if (path === '/browser/binary') return receiveBinary(req, res, state, respond);
  if (path === '/browser/render-page') return receiveRenderPage(req, res, state, respond);
  if (path === '/browser/snapshot') return receiveSnapshot(req, res, state, respond);
  if (path === '/browser/ready' || path === '/browser/result' || path === '/browser/leave' || path === '/browser/dirty' || path === '/browser/log') {
    return handleBrowserPost(req, res, state, path, respond);
  }
  const action = path.startsWith('/control/') ? path.slice(9) : '';
  if (ACTIONS.has(action)) return handleControl(req, res, state, action, shutdown, respond);
  return respond.reply(res, 404, { error: 'not_found' });
}

async function serve(directory, assets, filename, source) {
  const backend = editorEngine;
  const state = new EditorSession(backend, directory, assets, filename, source);
  const respond = createResponder(backend.csp);
  let host;
  let cleanup;
  let idle;
  const server = createServer({
    headersTimeout: 15_000,
    requestTimeout: REQUEST_TIMEOUT_MS,
    connectionsCheckingInterval: 1_000,
  }, (req, res) => {
    handle(req, res, state, host, shutdown, respond).catch((error) => {
      if (res.headersSent || res.destroyed) res.destroy();
      else respond.reply(res, error?.code === 'ENOENT' ? 404 : 500, { error: error?.code === 'ENOENT' ? 'not_found' : 'server_error' });
    });
  });
  server.setTimeout(REQUEST_TIMEOUT_MS, (socket) => socket.destroy());
  server.maxConnections = 32;

  const discard = () => cleanup ??= (async () => {
    await state.logWrites.catch(() => {});
    const keepLatest = state.snapshots.at(-1);
    const keepLog = state.logEntries.length > 0;
    await Promise.all([
      ...['server.json', 'server.tmp', 'initial.pptx'].map((name) => rm(join(directory, name), { force: true }).catch(() => {})),
      ...(keepLatest
        ? state.snapshots.slice(0, -1).map((item) => rm(item.path, { force: true }).catch(() => {}))
        : [rm(join(directory, 'snapshots'), { recursive: true, force: true }).catch(() => {})]),
    ]);
    if (!keepLatest && !keepLog) await rmdir(directory).catch(() => {});
  })();

  async function shutdown(force = false) {
    state.stop();
    clearInterval(idle);
    if (server.listening) server.close();
    if (force) server.closeAllConnections();
    await discard();
  }

  try {
    server.listen(0, HOST);
    await once(server, 'listening');
    const { port } = server.address();
    host = `${HOST}:${port}`;
    const staged = join(directory, 'server.tmp');
    await writeFile(
      staged,
      JSON.stringify({ port, browser: state.browser, control: state.control }),
      { flag: 'wx', mode: 0o600 },
    );
    await rename(staged, join(directory, 'server.json'));
    state.recordLog('server', 'info', 'server.started', { port, filename });
    idle = setInterval(() => {
      if (now() - state.activity > SERVER_IDLE_MS) {
        state.recordLog('server', 'warn', 'server.idle_timeout');
        void shutdown(true);
      }
    }, 60_000);
    idle.unref();
    // Ignore SIGHUP so closing the invoking shell does not tear down the detached editor daemon.
    if (process.platform !== 'win32') process.on('SIGHUP', () => {});
    process.once('SIGTERM', () => {
      state.recordLog('server', 'warn', 'server.signal', { signal: 'SIGTERM' });
      void shutdown(true);
    });
    process.once('SIGINT', () => {
      state.recordLog('server', 'warn', 'server.signal', { signal: 'SIGINT' });
      void shutdown(true);
    });
    process.once('uncaughtException', (err) => {
      state.recordLog('server', 'error', 'server.error', { reason: err?.message || 'uncaughtException' });
      void shutdown(true);
    });
    process.once('unhandledRejection', (err) => {
      state.recordLog('server', 'error', 'server.error', { reason: err?.message || String(err) });
    });
  } catch (error) {
    await shutdown(true);
    throw error;
  }
}

const entry = process.argv[1];
if (entry && realpathSync(entry) === import.meta.filename && process.argv[2] === '--serve' && process.argv.length === 7) {
  await serve(...process.argv.slice(3));
}
