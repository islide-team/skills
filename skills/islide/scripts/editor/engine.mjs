import { readdir } from 'node:fs/promises';

import { Failure, readAsset } from '../https.mjs';
import { assetFile, DEPENDENCIES_ROOT, installedAssets, installZipAssets, resolveMirrorUrl } from './assets.mjs';
import { findFallbackFont } from './fonts.mjs';

const CHECKSUMS = 'https://github.com/islide-team/deckcraft/releases/latest/download/SHA256SUMS.txt';
const GITHUB = 'https://github.com/islide-team/deckcraft/releases/download/';
const WEB_CHECKSUM = /^([a-f0-9]{64})[ \t]+\*?(deckcraft-web-(\d+\.\d+\.\d+)\.zip)$/gim;
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'";

export async function engineEntry(assets) {
  const entries = await readdir(assets);
  const modules = entries.filter((name) => /^deckcraft-web-[a-f0-9]+\.js$/.test(name));
  const wasms = entries.filter((name) => /^deckcraft-web-[a-f0-9]+_bg\.wasm$/.test(name));
  if (modules.length !== 1 || wasms.length !== 1) return null;
  const [module] = modules;
  const [wasm] = wasms;
  return (await assetFile(assets, module)) && (await assetFile(assets, wasm)) ? { module, wasm } : null;
}

async function fetchRelease(signal) {
  const response = await readAsset(CHECKSUMS, { limit: 256 * 1024, signal });
  if (response.status !== 200 || !response.body) {
    throw new Failure(`Official editor dependency checksums returned HTTP ${response.status}`);
  }
  const checksums = response.body.toString('utf8').replaceAll('\r\n', '\n');
  const matches = [...checksums.matchAll(WEB_CHECKSUM)];
  if (matches.length !== 1) throw new Failure('Official checksums must list exactly one Web editor dependency ZIP');
  const [, hash, filename, version] = matches[0];
  const official = `${GITHUB}v${version}/${filename}`;
  return {
    version,
    prefix: filename.slice(0, -4),
    digest: hash.toLowerCase(),
    url: resolveMirrorUrl(official, process.env.GITHUB_MIRROR),
  };
}

export const editorEngine = {
  adapter: 'adapter.js',
  csp: CSP,
  mimeTypes: {
    '.js': 'text/javascript; charset=utf-8',
    '.wasm': 'application/wasm',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttc': 'font/collection',
  },
  installedAssets: () => installedAssets(DEPENDENCIES_ROOT, engineEntry),
  ensureAssets: (signal, { update = false } = {}) => installZipAssets({
    root: DEPENDENCIES_ROOT,
    probe: engineEntry,
    fetchRelease,
    signal,
    update,
  }),
  async entryScript(assets) {
    const entry = await engineEntry(assets);
    if (!entry) return null;
    return `import init from "/web/${entry.module}";\nexport const wasmUrl = "/web/${entry.wasm}";\nexport function startEngine(module_or_path = wasmUrl) { return init({ module_or_path }); }\n`;
  },
  fallbackFont: findFallbackFont,
};
