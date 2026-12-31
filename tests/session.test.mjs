import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';

import { cli, isolatedEnv, runCli } from './cli-helpers.mjs';

const exec = promisify(execFile);
const SESSIONS = '/agent/sessions';
const SESSION_ID = 'ab'.repeat(32);
const STATUS = `${SESSIONS}/${SESSION_ID}`;
const opensslAvailable = !spawnSync('openssl', ['version']).error;
let directory, cert, key, certPath, version;

before(async () => {
  if (!opensslAvailable) return;
  directory = await mkdtemp(join(tmpdir(), 'islide-session-test-'));
  certPath = join(directory, 'cert.pem');
  const keyPath = join(directory, 'key.pem');
  const config = join(directory, 'openssl.cnf');
  await writeFile(config, '[req]\nprompt = no\ndistinguished_name = dn\nx509_extensions = ext\n' +
    '[dn]\nCN = iSlide local test\n[ext]\nsubjectAltName = IP:127.0.0.1\nbasicConstraints = critical,CA:TRUE\n');
  await exec('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1',
    '-config', config, '-keyout', keyPath, '-out', certPath], { timeout: 15_000 });
  [cert, key] = await Promise.all([readFile(certPath), readFile(keyPath)]);
  const skill = await readFile(join(dirname(cli), '..', 'SKILL.md'), 'utf8');
  version = skill.match(/^  version: "([\d.]+)"$/m)[1];
});

after(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

function reply(data, status = 200) {
  return [status, { 'Content-Type': 'application/json' }, JSON.stringify({ code: 0, msg: 'ok', data })];
}

function integration(name, run, options = {}) {
  test(name, { skip: !opensslAvailable ? 'openssl is needed for local TLS' : false, ...options }, async (t) => {
    const temp = await mkdtemp(join(directory, 'case-'));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const cwd = join(temp, 'cwd');
    const cache = join(temp, 'cache');
    await Promise.all([mkdir(cwd), mkdir(cache)]);
    const responses = new Map();
    const requests = [];
    const server = createServer({ key, cert }, async (req, res) => {
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const route = `${req.method} ${req.url}`;
        requests.push({ route, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
        const item = (responses.get(route) ?? responses.get(route.split('?')[0]))?.shift();
        const [status, headers, body] = (typeof item === 'function' ? await item() : item) ?? [404, {}, ''];
        if (res.destroyed) return;
        res.writeHead(status, headers);
        res.end(body);
      } catch (error) {
        res.destroy(error);
      }
    });
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `https://127.0.0.1:${server.address().port}`;
    const env = isolatedEnv({
      HOME: temp, USERPROFILE: temp, TMPDIR: cache, TMP: cache, TEMP: cache,
      ISLIDE_AGENT_BASE_URL: origin, NODE_EXTRA_CA_CERTS: certPath,
    });
    const on = (route, ...items) => responses.set(route, (responses.get(route) ?? []).concat(items));
    const routes = () => requests.map(({ route }) => route);

    function output(result, expectedExit) {
      assert.equal(result.exitCode, expectedExit, result.stdout + result.stderr);
      assert.ok(!result.stderr.includes(SESSION_ID));
      const envelope = JSON.parse(result.stdout);
      for (const field of ['code', 'msg', 'data']) assert.ok(Object.hasOwn(envelope, field), result.stdout);
      assert.equal(envelope.code === 0, expectedExit === 0);
      return { envelope, stdout: result.stdout };
    }

    async function cliRun(args, { exit = 0, timeout = 8_000, env: overrides } = {}) {
      return output(await runCli(args, { cwd, env: { ...env, ...overrides }, timeout }), exit);
    }

    async function session(args, options) {
      return (await cliRun(['session', ...args], options)).envelope;
    }

    function selected(sourceUrl, design = '# Design') {
      on(`GET ${STATUS}`, reply({ status: 'selected' }));
      on(`GET ${STATUS}/data`, reply({ design_md_url: `${origin}/design.md`, file_url: sourceUrl }));
      on('GET /design.md', [200, { 'Content-Type': 'text/markdown' }, design]);
    }

    await run({ t, requests, routes, on, origin, cliRun, session, selected, output, cwd, cache, env });
  });
}

integration('create sends metadata and fetch preserves service fields and numeric precision', async ({ on, session, cliRun, requests, routes, cwd, origin }) => {
  const created = { session_id: SESSION_ID, select_url: `${origin}/select`, status: 'pending', extra: ['kept'] };
  on(`POST ${SESSIONS}`, reply(created));
  assert.deepEqual((await session(['create', '--content-id', 'original-id', '--query', '年度经营复盘'], {
    env: { CLAUDECODE: '1' },
  })).data, created);
  const [create] = requests;
  assert.equal(create.headers['app-language'], 'zh-Hans');
  assert.ok(create.headers['user-agent'].startsWith(`islide-cli/${version} `));
  assert.ok(create.headers['user-agent'].endsWith(' agent/claude-code'));
  assert.equal(create.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(create.body), { content_id: 'original-id', query: '年度经营复盘' });

  const design = '# Design\n\n保留正文和换行。\n';
  const referenceUrl = `${origin}/reference.png`;
  on(`GET ${STATUS}`, reply({ status: 'selected' }));
  on(`GET ${STATUS}/data`, [200, {}, '{"code":0,"msg":"ok","future":900719925474099312345,"data":' +
    `{"design_md_url":"${origin}/asset","source_type":"private","reference_images":["${referenceUrl}"],` +
    '"unknown":{"precise":0.12345678901234567890123456789,"extreme":1e+10000}}}']);
  on('GET /asset', [302, { Location: '/design.md' }, '']);
  on('GET /design.md', [200, { 'Content-Type': 'text/markdown' }, `\ufeff${design}`]);
  const { envelope: { data }, stdout } = await cliRun(['session', 'fetch', SESSION_ID, '--wait', '0']);
  assert.ok(basename(data.design_md_file).endsWith('-asset.md'));
  assert.equal(await readFile(data.design_md_file, 'utf8'), design);
  if (process.geteuid) assert.equal((await stat(data.design_md_file)).mode & 0o077, 0);
  assert.equal(data.source_type, 'private');
  assert.deepEqual(data.source_preview_images, [referenceUrl]);
  assert.ok(!Object.hasOwn(data, 'design_md_url') && !Object.hasOwn(data, 'design_md'));
  assert.ok(!Object.hasOwn(data, 'reference_images'));
  assert.match(stdout, /"future":900719925474099312345/);
  assert.match(stdout, /"precise":0\.12345678901234567890123456789/);
  assert.match(stdout, /"extreme":1e\+10000/);
  assert.deepEqual(routes(), [`POST ${SESSIONS}`, `GET ${STATUS}`, `GET ${STATUS}/data`, 'GET /asset', 'GET /design.md']);
  for (const { headers } of requests.slice(-2)) {
    for (const name of ['authorization', 'cookie', 'app-language', 'referer']) assert.ok(!Object.hasOwn(headers, name));
  }
  assert.deepEqual(await readdir(cwd), []);
});

integration('User-Agent picks dedicated host markers in precedence order without including values', async ({ session, on, requests }) => {
  for (const [env, host] of [
    [{ DUMATE_EDITION: 'local', OPENCODE: '1' }, 'dumate'],
    [{ QODERCN_CLI: '1', OPENCODE: '1' }, 'qoder'],
    [{ QODER_CLI: '1' }, 'qoder'],
    [{ QWENWORK_CLI_SHELL_COMMAND: '', QWEN_CODE: '1' }, 'qwenwork'],
    [{ __MAVIS_MCODE_TOOLS_RUNTIME_EXECUTABLE: 'local-executable' }, 'minimax-code'],
    [{ TRAE_BRAND_NAME: 'local', AI_AGENT: 'TRAE' }, 'trae'],
    [{ GROK_AGENT: '1', CLAUDECODE: '1' }, 'grok'],
    [{ DEVIN_PROJECT_DIR: '' }, 'devin'],
    [{ AI_AGENT: 'devin', COPILOT_MODEL: 'model' }, ''],
  ]) {
    on(`GET ${STATUS}`, reply({ status: 'pending' }));
    await session(['wait', SESSION_ID, '--wait', '0'], { env });
    const agent = requests.at(-1).headers['user-agent'];
    assert.equal(agent.split(' agent/')[1] ?? '', host);
  }
});

integration('source downloads stream into a private cache keyed by path, not signature', async ({ on, session, routes, requests, origin, cache, selected }) => {
  const source = '/a/My%20sample%3F.pptx';
  const body = Buffer.from([0, 255, 1, 2]);
  selected(`${origin}${source}?signature=first`);
  on(`GET ${source}?signature=first`, [302, { Location: '/bytes?opaque=token' }, '']);
  on('GET /bytes?opaque=token', [200, {}, body]);
  const initial = (await session(['fetch', SESSION_ID, '--wait', '0'])).data;
  assert.ok(!Object.hasOwn(initial, 'file_url') && !Object.hasOwn(initial, 'file_error'));
  assert.equal(await readFile(initial.design_md_file, 'utf8'), '# Design');
  assert.ok(basename(initial.file).endsWith('-My_sample.pptx'));
  const cacheDirectory = join(cache, process.geteuid ? `iSlide-${process.geteuid()}` : 'iSlide');
  // Canonicalization can add /private before /var on macOS.
  assert.equal(basename(dirname(initial.file)), basename(cacheDirectory));
  if (process.geteuid) {
    const info = await stat(dirname(initial.file));
    assert.equal(info.uid, process.geteuid());
    assert.equal(info.mode & 0o077, 0);
    assert.equal((await stat(initial.file)).mode & 0o077, 0);
  }
  assert.deepEqual(await readFile(initial.file), body);
  assert.deepEqual(routes(), [`GET ${STATUS}`, `GET ${STATUS}/data`, 'GET /design.md', `GET ${source}?signature=first`, 'GET /bytes?opaque=token']);

  requests.length = 0;
  selected(`${origin}${source}?signature=second#ignored`);
  assert.equal((await session(['fetch', SESSION_ID, '--wait', '0'])).data.file, initial.file);
  assert.deepEqual(routes(), [`GET ${STATUS}`, `GET ${STATUS}/data`, 'GET /design.md']);
  const expired = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  await utimes(initial.file, expired, expired);
  selected(`${origin}${source}?signature=third`);
  on(`GET ${source}?signature=third`, [200, {}, 'replacement']);
  assert.equal((await session(['fetch', SESSION_ID, '--wait', '0'])).data.file, initial.file);
  assert.equal(await readFile(initial.file, 'utf8'), 'replacement');
});

integration('a missing or failed source leaves the required design usable', async ({ on, session, routes, requests, origin, selected, cache }) => {
  for (const source of [null, [403, {}, ''], [302, { Location: 'http://127.0.0.1:1/private' }, ''],
    [200, { 'Content-Length': '8', Connection: 'close' }, 'short'],
    [200, { 'Content-Length': String(300 * 1024 * 1024 + 1) }, '']]) {
    requests.length = 0;
    selected(source ? `${origin}/source.pptx` : null);
    if (source) on('GET /source.pptx', source);
    const { data } = await session(['fetch', SESSION_ID, '--wait', '0']);
    assert.ok(basename(data.design_md_file).endsWith('-design.md'));
    assert.equal(await readFile(data.design_md_file, 'utf8'), '# Design');
    assert.deepEqual(data, { design_md_file: data.design_md_file, ...(source ? { file: null } : {}) });
    assert.deepEqual(routes(), [`GET ${STATUS}`, `GET ${STATUS}/data`, 'GET /design.md', ...(source ? ['GET /source.pptx'] : [])]);
  }
  for (const entry of await readdir(cache)) {
    const files = await readdir(join(cache, entry));
    assert.ok(files.every(name => name.endsWith('-design.md')), files.join(', '));
  }
});

integration('fetch rejects oversized, empty, non-UTF-8, and HTML design responses', async ({ on, session, requests, routes, origin }) => {
  for (const [headers, design, message] of [
    [{}, Buffer.alloc(16 * 1024 * 1024 + 1, 0x23), /exceeds the allowed size/],
    [{}, '\u2002\ufeff \n<!DOCTYPE HTML><html>Not Markdown</html>', /empty or HTML/],
    [{}, '\ufeff\u2002\n', /empty or HTML/],
    [{}, Buffer.from([0xff]), /not valid UTF-8/],
    [{ 'Content-Type': 'text/html' }, 'Markup', /HTML instead of Markdown/],
  ]) {
    requests.length = 0;
    on(`GET ${STATUS}`, reply({ status: 'selected' }));
    on(`GET ${STATUS}/data`, reply({ design_md_url: `${origin}/design`, file_url: `${origin}/source` }));
    on('GET /design', [200, headers, design]);
    const result = await session(['fetch', SESSION_ID, '--wait', '0'], { exit: 1 });
    assert.equal(result.code, -1);
    assert.equal(result.data, null);
    assert.match(result.msg, message);
    assert.deepEqual(routes(), [`GET ${STATUS}`, `GET ${STATUS}/data`, 'GET /design']);
  }
});

integration('create and cancel send one POST even on failure; API never follows redirects', async ({ on, session, requests, routes }) => {
  for (const [path, args] of [[SESSIONS, ['create']], [`${STATUS}/cancel`, ['cancel', SESSION_ID]]]) {
    for (const status of [503, 421, 302]) {
      requests.length = 0;
      on(`POST ${path}`, [status, { Location: '/do-not-follow' }, '']);
      const result = await session(args, { exit: 1 });
      assert.deepEqual(result, { code: -1, msg: `API returned HTTP ${status}`, data: null });
      assert.deepEqual(routes(), [`POST ${path}`]);
      assert.deepEqual(JSON.parse(requests[0].body), {});
    }
  }
  requests.length = 0;
  on(`GET ${STATUS}`, [302, { Location: '/do-not-follow' }, '']);
  assert.equal((await session(['wait', SESSION_ID, '--wait', '0'], { exit: 1 })).code, -1);
  assert.deepEqual(routes(), [`GET ${STATUS}`]);
});

integration('explicit version rejection passes through unchanged without a retry or upgrade request', async ({ on, session, requests, routes, origin }) => {
  const notice = { code: 42, msg: `Your iSlide version is no longer supported; see ${origin}/update`, data: null, extra: 'kept' };
  for (const status of [200, 426]) {
    requests.length = 0;
    on(`POST ${SESSIONS}`, [status, {}, JSON.stringify(notice)]);
    assert.deepEqual(await session(['create'], { exit: 1 }), notice);
    assert.deepEqual(routes(), [`POST ${SESSIONS}`]);
  }
  requests.length = 0;
  on(`GET ${STATUS}`, [503, {}, JSON.stringify(notice)]);
  assert.deepEqual(await session(['wait', SESSION_ID, '--wait', '0'], { exit: 1 }), notice);
  assert.deepEqual(routes(), [`GET ${STATUS}`]);
});

integration('read-only status retries transient server failures, but waits have a hard deadline', async ({ on, session, requests, routes }) => {
  on(`GET ${STATUS}`, [503, {}, ''], reply({ status: 'expired' }));
  assert.deepEqual((await session(['wait', SESSION_ID, '--wait', '5'])).data, { status: 'expired' });
  assert.deepEqual(routes(), [`GET ${STATUS}`, `GET ${STATUS}`]);

  requests.length = 0;
  const pending = { status: 'pending', retry_after_seconds: 60, unrecognized: 'preserved' };
  on(`GET ${STATUS}`, reply(pending));
  const started = performance.now();
  assert.deepEqual((await session(['fetch', SESSION_ID, '--wait', '1'])).data, pending);
  assert.ok(performance.now() - started >= 900);
  assert.deepEqual(routes(), [`GET ${STATUS}`]);

  requests.length = 0;
  const blocked = Promise.withResolvers();
  on(`GET ${STATUS}`, () => blocked.promise);
  try {
    const result = await session(['wait', SESSION_ID, '--wait', '1'], { exit: 1, timeout: 5_000 });
    assert.match(result.msg, /budget expired before receiving a status/);
    assert.deepEqual(routes(), [`GET ${STATUS}`]);
  } finally {
    blocked.resolve(reply({ status: 'selected' }));
  }
});

integration('untrusted TLS and insecure global TLS settings prevent API requests', async ({ session, routes, origin }) => {
  for (const env of [{ NODE_EXTRA_CA_CERTS: '' }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' }]) {
    assert.equal((await session(['create'], { exit: 1, env })).code, -1);
    assert.deepEqual(routes(), []);
  }
  for (const value of [`http://${origin.slice(8)}`, origin.replace('https://', 'https://@'), `${origin}?`, `${origin}#`]) {
    assert.equal((await session(['create'], { exit: 1, env: { ISLIDE_AGENT_BASE_URL: value } })).code, -2);
    assert.deepEqual(routes(), []);
  }
});

integration('interrupting a second poll returns the pending state without further calls', async ({ on, routes, cwd, env, output }) => {
  const pending = { status: 'pending', retry_after_seconds: 1 };
  const secondPoll = Promise.withResolvers();
  const blocked = Promise.withResolvers();
  on(`GET ${STATUS}`, reply(pending), () => {
    secondPoll.resolve();
    return blocked.promise;
  });
  const child = spawn(process.execPath, [cli, 'session', 'fetch', SESSION_ID, '--wait', '30'], { cwd, env });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const closed = once(child, 'close');
  const limit = new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for child process')), 6_000).unref());
  try {
    await Promise.race([secondPoll.promise, limit]);
    child.kill('SIGINT');
    const [exitCode] = await Promise.race([closed, limit]);
    assert.deepEqual(output({ exitCode, stdout, stderr }, 0).envelope.data, pending);
    assert.deepEqual(routes(), [`GET ${STATUS}`, `GET ${STATUS}`]);
  } finally {
    blocked.resolve(reply({ status: 'selected' }));
    if (child.exitCode === null) child.kill('SIGKILL');
    await closed;
  }
}, { skip: process.platform === 'win32' || !opensslAvailable });
