import { setTimeout as sleep } from 'node:timers/promises';

const TIMEOUT_MS = 15_000;
const ASSET_REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 4;
const UNSAFE_URL_CHARS = /[\u0000- \u007f\\]/u;
const TRANSIENT_ERRORS = new Set([
  'EAI_AGAIN', 'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT',
  'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
]);

export class Failure extends Error {
  constructor(message, { retryable = false } = {}) {
    super(message);
    this.code = -1;
    this.retryable = retryable;
  }
}

export class BudgetExpired extends Failure {
  constructor() {
    super('Request timed out');
  }
}

export class Interrupted extends Failure {
  constructor() {
    super('Operation interrupted');
  }
}

function parseUrl(input, base) {
  try {
    return base === undefined ? new URL(input) : new URL(input, base);
  } catch {
    return null;
  }
}

export function isHttpsUrl(value) {
  if (typeof value !== 'string' || UNSAFE_URL_CHARS.test(value)) return false;
  const authority = /^https:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes('@')) return false;
  const url = parseUrl(value);
  return Boolean(url?.hostname && url.port !== '0');
}

function remainingTime(deadline, signal) {
  if (signal?.aborted) throw new Interrupted();
  const remaining = deadline === undefined ? Infinity : deadline - performance.now();
  if (remaining <= 0) throw new BudgetExpired();
  return remaining;
}

export async function sleepWithDeadline(seconds, deadline, signal) {
  const remaining = remainingTime(deadline, signal);
  const duration = seconds * 1000;
  try {
    await sleep(Math.ceil(Math.min(duration, remaining)), undefined, { signal });
  } catch (error) {
    if (signal?.aborted) throw new Interrupted();
    throw error;
  }
  remainingTime(deadline, signal);
  if (duration >= remaining) throw new BudgetExpired();
}

async function* boundedBody(response, limit, progress) {
  const header = response.headers.get('content-length');
  const length = header !== null && /^[0-9]{1,20}$/.test(header) ? Number(header) : undefined;
  if (length !== undefined && length > limit) throw new Failure('Response exceeds the allowed size');
  let received = 0;
  for await (const chunk of response.body ?? []) {
    received += chunk.byteLength;
    if (received > limit) throw new Failure('Response exceeds the allowed size');
    progress?.(chunk);
    yield chunk;
  }
  const encoding = response.headers.get('content-encoding');
  if ((!encoding || encoding.toLowerCase() === 'identity') && length !== undefined && received !== length) {
    throw new Failure('Response ended before its declared length', { retryable: true });
  }
}

async function readBytes(response, limit) {
  const chunks = [];
  for await (const chunk of boundedBody(response, limit)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function withResponse(url, init, deadline, consume, idle = null) {
  if (!isHttpsUrl(url)) throw new Failure('Request URL must use HTTPS without credentials');
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Failure('TLS certificate verification must be enabled');
  }
  const { signal } = init;
  const remaining = remainingTime(deadline, signal);
  const timeout = AbortSignal.timeout(Math.ceil(idle ? remaining : Math.min(TIMEOUT_MS, remaining)));
  const requestSignal = AbortSignal.any([timeout, signal, idle?.signal].filter(Boolean));
  let response;
  try {
    idle?.refresh();
    response = await fetch(url, { ...init, signal: requestSignal, redirect: 'manual' });
    const body = await consume(response, requestSignal);
    remainingTime(deadline, signal);
    return { status: response.status, headers: response.headers, body };
  } catch (error) {
    remainingTime(deadline, signal);
    if (timeout.aborted || idle?.signal.aborted || error.cause?.code === 'UND_ERR_CONNECT_TIMEOUT') {
      throw new Failure('Request timed out', { retryable: true });
    }
    if (error instanceof Failure) throw error;
    throw new Failure('Network or TLS request failed', {
      retryable: TRANSIENT_ERRORS.has(error.cause?.code),
    });
  } finally {
    idle?.stop();
    if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
  }
}

export function fetchBytes(url, init, { limit, deadline } = {}) {
  return withResponse(url, init, deadline, async (response) => {
    if (!response.body) return null;
    if (response.ok) return readBytes(response, limit);
    if (response.status >= 400 && response.status < 600) {
      // An unusable error body must not hide the HTTP status.
      return readBytes(response, limit).catch(() => null);
    }
    return null;
  });
}

function assetRedirect(url, location) {
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(location) || location.startsWith('//');
  if (UNSAFE_URL_CHARS.test(location) ||
      (absolute && !isHttpsUrl(location.startsWith('//') ? `https:${location}` : location))) {
    throw new Failure('Invalid redirect URL');
  }
  const target = parseUrl(location, url);
  if (!target || !isHttpsUrl(target.href)) throw new Failure('Invalid redirect URL');
  return target.href;
}

async function fetchAsset(url, { headers, signal, deadline = performance.now() + TIMEOUT_MS }, consume, idle) {
  for (let hop = 0; ; hop++) {
    const response = await withResponse(url, { headers, signal }, deadline, (current, requestSignal) =>
      current.status === 200 ? consume(current, requestSignal) : null, idle);
    if (!ASSET_REDIRECTS.has(response.status)) return response;
    const location = response.headers.get('location');
    if (!location || hop === MAX_REDIRECTS) throw new Failure('Redirect is missing or exceeds the limit');
    url = assetRedirect(url, location);
  }
}

export function readAsset(url, { limit, ...options }) {
  return fetchAsset(url, options, response => readBytes(response, limit));
}

export function downloadAsset(url, file, { limit, onChunk, ...options }) {
  const stalled = new AbortController();
  let timer;
  const idle = {
    signal: stalled.signal,
    refresh() {
      this.stop();
      timer = setTimeout(() => stalled.abort(), TIMEOUT_MS);
      timer.unref();
    },
    stop() { clearTimeout(timer); },
  };
  return fetchAsset(url, options, async (response, signal) => {
    const body = boundedBody(response, limit, chunk => {
      idle.refresh();
      onChunk?.(chunk);
    });
    await file.writeFile(body, { signal });
    return null;
  }, idle);
}
