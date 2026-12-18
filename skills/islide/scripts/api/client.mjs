import { release } from 'node:os';

import { downloadAsset, Failure, fetchBytes, isHttpsUrl, readAsset, sleepWithDeadline } from '../https.mjs';
import { readSkillVersion } from '../skill.mjs';
import { detectAgent } from './agent.mjs';

const DEFAULT_BASE = 'https://api.islide.cc';
const API_LIMIT = 4 * 1024 * 1024;
const READ_RETRY_DELAYS = [1, 2, 4];
const JSON_INTEGER = /^-?(?:0|[1-9][0-9]*)$/;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export class InvalidInput extends Error {
  constructor(message = 'Invalid arguments; see --help') {
    super(message);
    this.code = -2;
  }
}

function resolveBaseUrl() {
  const base = process.env.ISLIDE_AGENT_BASE_URL || DEFAULT_BASE;
  if (!isHttpsUrl(base) || /[?#]/.test(base)) {
    throw new InvalidInput('ISLIDE_AGENT_BASE_URL must be an HTTPS base URL without credentials, query, or fragment');
  }
  return base.replace(/\/+$/, '');
}

function buildUserAgent() {
  const version = readSkillVersion();
  const platform = { darwin: 'darwin', win32: 'windows', linux: 'linux' }[process.platform] ?? 'unknown';
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  const osRelease = release();
  const osLabel = /^[0-9A-Za-z._+-]+$/.test(osRelease) ? `${platform} ${osRelease}` : platform;
  const host = detectAgent();
  return `islide-cli/${version} (${osLabel}; ${arch})${host ? ` agent/${host}` : ''}`;
}

function decodeApiResponse({ status, body }) {
  const httpFailure = new Failure(`API returned HTTP ${status}`, { retryable: status >= 500 && status < 600 });
  if (status !== 200 && (status < 400 || status >= 600)) throw httpFailure;
  let result;
  try {
    // JSON.rawJSON lets the CLI keep the exact numeric tokens, even if Number rounded or overflowed.
    result = JSON.parse(utf8.decode(body), (_key, value, context) => {
      if (typeof value !== 'number') return value;
      return Number.isSafeInteger(value) && JSON_INTEGER.test(context.source)
        ? value
        : JSON.rawJSON(context.source);
    });
  } catch {
    if (status !== 200) throw httpFailure;
    throw new Failure('API response is not valid UTF-8 JSON');
  }
  if (!result || typeof result !== 'object' || Array.isArray(result) ||
      !(Number.isInteger(result.code) || (JSON.isRawJSON(result.code) && JSON_INTEGER.test(result.code.rawJSON))) ||
      !Object.hasOwn(result, 'data')) {
    if (status !== 200) throw httpFailure;
    throw new Failure('API response must contain an integer code and a data field');
  }
  if (status !== 200 && (result.code === 0 || typeof result.msg !== 'string')) throw httpFailure;
  return result;
}

function postJson(json, headers, signal) {
  const payload = Buffer.from(JSON.stringify(json));
  // A one-use stream prevents fetch from replaying a POST on HTTP 421.
  return {
    method: 'POST', signal, duplex: 'half',
    headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': String(payload.length) },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(payload);
        controller.close();
      },
    }),
  };
}

export function createAgentApi(signal) {
  const base = resolveBaseUrl();
  const userAgent = buildUserAgent();
  const headers = {
    'User-Agent': userAgent,
    'App-Language': 'zh-Hans',
    Accept: 'application/json',
  };

  const assetHeaders = { 'User-Agent': userAgent };

  async function send(init, path, { params, deadline } = {}) {
    const url = base + path + (params?.size ? `?${params}` : '');
    for (let attempt = 0; ; attempt++) {
      try {
        return decodeApiResponse(await fetchBytes(url, init, { limit: API_LIMIT, deadline }));
      } catch (error) {
        if (init.method !== 'GET' || !error.retryable || attempt === READ_RETRY_DELAYS.length) throw error;
      }
      await sleepWithDeadline(READ_RETRY_DELAYS[attempt], deadline, signal);
    }
  }

  return {
    get: (path, options) => send({ method: 'GET', headers, signal }, path, options),
    post: (path, json) => send(postJson(json, headers, signal), path),
    readAsset: (url, options) => readAsset(url, { ...options, signal, headers: assetHeaders }),
    downloadAsset: (url, file, options) => downloadAsset(url, file, { ...options, signal, headers: assetHeaders }),
  };
}
