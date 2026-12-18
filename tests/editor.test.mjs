import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import AdmZip from 'adm-zip';

import { cli, copyInstalledSkill, isolatedEnv, runCli } from './cli-helpers.mjs';

const CLIENT = '1'.repeat(32);

async function fixture(t) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'islide-editor-test-')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const home = join(directory, 'home');
  const tmp = join(directory, 'tmp');
  const skill = join(directory, 'skill');
  const localCli = join(skill, 'scripts', basename(cli));
  copyInstalledSkill(skill);
  const assets = join(skill, 'assets', 'editor', 'dependencies');
  await Promise.all([mkdir(home), mkdir(tmp), mkdir(join(assets, 'fonts'), { recursive: true })]);
  await Promise.all([
    writeFile(join(assets, 'deckcraft-web-abcd.js'), ''),
    writeFile(join(assets, 'deckcraft-web-abcd_bg.wasm'), ''),
    writeFile(join(assets, 'fonts', 'LXGWWenKai-Regular.ttf'), 'font-bytes'),
  ]);
  const env = isolatedEnv({ HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp, NO_PROXY: '*' });
  const source = join(directory, 'original input.pptx');
  const original = Buffer.from('original presentation bytes');
  await writeFile(source, original);

  async function editor(args, ok = true, extraOptions = {}) {
    const result = await runCli(['editor', ...args], { cwd: directory, env, timeout: 20_000, ...extraOptions }, localCli);
    assert.equal(result.stderr, '');
    const response = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(response).sort(), ['code', 'data', 'msg']);
    assert.equal(result.exitCode, ok ? 0 : 1, result.stdout);
    assert.equal(response.code === 0, ok, result.stdout);
    return response;
  }

  async function withEditor(callback) {
    const opened = (await editor(['start', source])).data;
    const session = opened.edit_session_id;
    try {
      assert.equal(opened.status, 'waiting_for_browser');
      const url = new URL(opened.url);
      assert.deepEqual([url.protocol, url.hostname, url.pathname], ['http:', '127.0.0.1', '/']);
      assert.ok(url.port);
      assert.equal(url.search, '');
      assert.match(url.hash, /^#session=[A-Za-z0-9_-]{43}$/);
      const token = new URLSearchParams(url.hash.slice(1)).get('session');
      await callback({ session, opened, browser, browserJob });

      function browser(path, data, { bearer = token, headers = {} } = {}) {
        return new Promise((done, reject) => {
          const post = data !== undefined;
          const body = Buffer.isBuffer(data) ? data : post ? Buffer.from(JSON.stringify(data)) : undefined;
          const req = request({
            hostname: url.hostname,
            port: url.port,
            path,
            agent: false,
            method: post ? 'POST' : 'GET',
            signal: AbortSignal.timeout(5_000),
            headers: {
              Authorization: `Bearer ${bearer}`,
              ...(post ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {}),
              ...headers,
            },
          }, async (res) => {
            try {
              const chunks = [];
              for await (const chunk of res) chunks.push(chunk);
              done({ status: res.statusCode, body: Buffer.concat(chunks), headers: res.headers });
            } catch (error) {
              reject(error);
            }
          });
          req.once('error', reject);
          req.end(body);
        });
      }

      async function browserJob(action, result, {
        args = [],
        parameters = {},
        ok = true,
        ext = 'pptx',
        meta,
        input,
        jobAction = action,
      } = {}) {
        const pending = editor([action, session, ...args], ok, input !== undefined ? { input } : {})
          .then((response) => ({ response }), (error) => ({ error }));
        let job;
        const deadline = performance.now() + 5_000;
        while (performance.now() < deadline) {
          const { status, body } = await browser(`/browser/next?client=${CLIENT}`);
          assert.equal(status, 200, body.toString());
          ({ job } = JSON.parse(body));
          if (job) break;
          const early = await Promise.race([pending, delay(20, null)]);
          if (early) assert.fail(`${action} finished before a browser job: ${early.error ?? JSON.stringify(early.response)}`);
        }
        assert.equal(job?.action, jobAction);
        for (const [key, value] of Object.entries(parameters)) assert.deepEqual(job[key], value);
        const { status, body } = Buffer.isBuffer(result)
          ? await browser('/browser/binary', result, {
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Editor-Client': CLIENT,
              'X-Editor-Job': job.id,
              'X-Editor-Ext': ext,
              ...(meta ? { 'X-Editor-Meta': encodeURIComponent(JSON.stringify(meta)) } : {}),
            },
          })
          : await browser('/browser/result', { client: CLIENT, id: job.id, ...result });
        assert.equal(status, 200, body.toString());
        const finished = await pending;
        if (finished.error) throw finished.error;
        return finished.response;
      }
    } finally {
      assert.equal((await editor(['stop', session])).data.status, 'stopped');
    }
  }

  return { directory, home, tmp, source, original, editor, withEditor };
}

test('CLI exchanges native help discovery, exec commands, and binary outputs with a browser session', async (t) => {
  const { directory, source, original, editor, withEditor } = await fixture(t);
  await withEditor(async ({ session, opened, browser, browserJob }) => {
    assert.equal((await browser('/web/')).status, 404);
    const { status, body, headers } = await browser('/engine.js');
    assert.equal(status, 200);
    assert.match(body.toString(), /import init from "\/web\/deckcraft-web-abcd\.js"/);
    assert.match(body.toString(), /wasmUrl = "\/web\/deckcraft-web-abcd_bg\.wasm"/);
    assert.match(body.toString(), /export function startEngine/);
    assert.match(headers['content-security-policy'], /'wasm-unsafe-eval'/);
    assert.equal((await browser('/web/deckcraft-web-abcd_bg.wasm')).headers['content-type'], 'application/wasm');
    const bundledFont = await browser('/fonts/LXGWWenKai-Regular.ttf');
    assert.equal(bundledFont.status, 200);
    assert.equal(bundledFont.headers['content-type'], 'font/ttf');
    assert.equal(bundledFont.body.toString(), 'font-bytes');
    assert.equal((await browser('/fonts/')).status, 404);
    assert.equal((await browser('/fonts/../deckcraft-web-abcd.js')).status, 404);

    const page = (await browser('/')).body.toString();
    assert.match(page, /id="editor-root"/);
    assert.match(page, /<script type="module" src="\/bridge\.js"><\/script>/);
    assert.match(page, /<title>Opening presentation<\/title>/);
    assert.doesNotMatch(page, /<header\b/);
    assert.doesNotMatch(page, /id="suggestion"/);

    const bridge = (await browser('/bridge.js')).body.toString();
    assert.match(bridge, /import\('\/adapter\.js'\)/);
    assert.doesNotMatch(bridge, /deckcraft/i);
    for (const locale of ["'zh-Hans'", "'zh-Hant'", 'en:', 'ja:', 'ko:']) {
      assert.ok(bridge.includes(locale), `bridge.js should include ${locale} messages`);
    }

    const adapter = (await browser('/adapter.js')).body.toString();
    assert.match(adapter, /export function createAdapter/);
    assert.match(adapter, /deckcraft:open/);

    const initial = await browser('/document');
    assert.equal(initial.status, 200);
    assert.equal(decodeURIComponent(initial.headers['x-presentation-name']), basename(source));
    assert.deepEqual(initial.body, original);

    assert.equal((await browser('/browser/ready', { client: CLIENT })).status, 200);
    const state = (await editor(['status', session])).data;
    assert.equal(state.status, 'ready');
    assert.equal(state.url, opened.url);
    assert.equal(state.filename, basename(source));
    assert.deepEqual(
      (await editor(['list'])).data.sessions.map(({ edit_session_id, url }) => ({ edit_session_id, url })),
      [{ edit_session_id: session, url: opened.url }],
    );

    const catalog = {
      rpc_methods: [{ id: 'ui.inspect', params: '{}' }],
      groups: { shape: 1 },
      commands: [{ id: 'shape.insert', label: 'Shapes', params: '{preset}' }],
    };
    const helpResult = (await browserJob('help', { data: catalog }, {
      args: ['--filter', 'shape.'],
      parameters: { filter: 'shape.' },
    })).data;
    assert.deepEqual(helpResult.commands, catalog.commands);
    assert.deepEqual(helpResult.rpc_methods, catalog.rpc_methods);

    const groupsResult = (await browserJob('help', { data: { rpc_methods: catalog.rpc_methods, groups: catalog.groups, total_commands: 1 } }, {
      args: ['--groups'],
      parameters: { groups: true },
    })).data;
    assert.deepEqual(groupsResult.groups, { shape: 1 });
    assert.equal(groupsResult.total_commands, 1);

    const docSnapshot = { path: basename(source), dirty: true, selection: { slide: 0, shapes: [21] } };
    const inspected = (await browserJob('exec', { data: docSnapshot }, {
      args: ['document.inspect'],
      parameters: { command: 'document.inspect', args: {}, save: false },
    })).data;
    assert.equal(inspected.command, 'document.inspect');
    assert.deepEqual(inspected.result, docSnapshot);

    const inserted = (await browserJob('exec', { data: { id: 22 } }, {
      args: ['shape.insertShape', '--args', '{"preset":"roundRect","x":100,"y":100}'],
      parameters: { command: 'shape.insertShape', args: { preset: 'roundRect', x: 100, y: 100 }, save: false },
    })).data;
    assert.deepEqual(inserted.result, { id: 22 });

    const canvas = randomBytes(400 * 1024);
    const exported = (await browserJob('exec', canvas, {
      args: ['file.saveBytes', '--args', '{"format":"pptx"}'],
      parameters: { command: 'file.saveBytes', args: { format: 'pptx' }, save: false },
      ext: 'pptx',
      meta: { format: 'pptx' },
    })).data;
    assert.equal(exported.result.format, 'pptx');
    assert.equal(exported.result.size_bytes, canvas.length);
    assert.ok(isAbsolute(exported.result.path));
    assert.equal(extname(exported.result.path), '.pptx');
    assert.notEqual(exported.result.path, source);
    assert.deepEqual(await readFile(exported.result.path), canvas);
    assert.deepEqual(await readFile(source), original);

    const shot = Buffer.from('fake-png-bytes');
    const customOut = join(directory, 'nested', 'shot.png');
    const savedShot = (await browserJob('exec', shot, {
      args: ['ui.screenshot', '--out', customOut],
      parameters: { command: 'ui.screenshot', args: {}, save: true },
      ext: 'png',
      meta: { width: 1280, height: 720 },
    })).data;
    assert.equal(savedShot.result.path, customOut);
    assert.equal(savedShot.result.width, 1280);
    assert.deepEqual(await readFile(customOut), shot);

    const overwriteDenied = await browserJob('exec', shot, {
      args: ['ui.screenshot', '--out', customOut],
      parameters: { command: 'ui.screenshot', args: {}, save: true },
      ext: 'png',
      ok: false,
    });
    assert.equal(overwriteDenied.data.status, 'invalid_input');
    assert.match(overwriteDenied.msg, /Refusing to overwrite/);

    const nativeError = await browserJob('exec', { error: 'editor_error', message: 'unknown command `bad.cmd`' }, {
      args: ['bad.cmd'],
      parameters: { command: 'bad.cmd', args: {}, save: false },
      ok: false,
    });
    assert.equal(nativeError.data.status, 'editor_error');
    assert.match(nativeError.msg, /unknown command/);

    const insertedFromStdin = (await browserJob('exec', { data: { id: 23 } }, {
      args: ['shape.insertShape', '--args', '-'],
      input: JSON.stringify({ preset: 'roundRect', text: 'line1\n"quoted" $100' }),
      parameters: { command: 'shape.insertShape', args: { preset: 'roundRect', text: 'line1\n"quoted" $100' }, save: false },
    })).data;
    assert.deepEqual(insertedFromStdin.result, { id: 23 });

    const batchSteps = [
      { command: 'shape.insertShape', args: { preset: 'roundRect', x: 100, y: 100 } },
      { command: 'document.inspect' },
    ];
    const normalizedSteps = [
      { command: 'shape.insertShape', args: { preset: 'roundRect', x: 100, y: 100 } },
      { command: 'document.inspect', args: {} },
    ];
    const batchPayload = {
      data: {
        total: 2,
        completed: 2,
        failed: 0,
        results: [
          { index: 0, command: 'shape.insertShape', ok: true, result: { id: 30 } },
          { index: 1, command: 'document.inspect', ok: true, result: docSnapshot },
        ],
      },
    };
    // 1. Inline --steps
    const batchOk = (await browserJob('batch', batchPayload, {
      args: ['--steps', JSON.stringify(batchSteps)],
      parameters: { steps: normalizedSteps, continue_on_error: false },
    })).data;
    assert.equal(batchOk.total, 2);
    assert.equal(batchOk.completed, 2);
    assert.equal(batchOk.failed, 0);
    assert.deepEqual(batchOk.results[0], { index: 0, command: 'shape.insertShape', ok: true, result: { id: 30 } });

    // 2. From JSON file (--file <path>)
    const stepsFile = join(directory, 'steps.json');
    await writeFile(stepsFile, JSON.stringify(batchSteps));
    const batchFromFile = (await browserJob('batch', batchPayload, {
      args: ['--file', stepsFile],
      parameters: { steps: normalizedSteps, continue_on_error: false },
    })).data;
    assert.equal(batchFromFile.completed, 2);

    // 3. From stdin (--file - and implicit piped stdin)
    const batchFromDash = (await browserJob('batch', batchPayload, {
      args: ['--file', '-'],
      input: JSON.stringify(batchSteps),
      parameters: { steps: normalizedSteps, continue_on_error: false },
    })).data;
    assert.equal(batchFromDash.completed, 2);

    const batchFromPipe = (await browserJob('batch', batchPayload, {
      input: JSON.stringify(batchSteps),
      parameters: { steps: normalizedSteps, continue_on_error: false },
    })).data;
    assert.equal(batchFromPipe.completed, 2);

    const batchStopped = await browserJob('batch', {
      data: {
        total: 2,
        completed: 1,
        failed: 1,
        stopped_at: 1,
        results: [
          { index: 0, command: 'shape.insertShape', ok: true, result: { id: 31 } },
          { index: 1, command: 'bad.cmd', ok: false, error: 'editor_error', message: 'unknown command `bad.cmd`' },
        ],
      },
    }, {
      args: ['--steps', JSON.stringify([{ command: 'shape.insertShape' }, { command: 'bad.cmd' }])],
      parameters: {
        steps: [
          { command: 'shape.insertShape', args: {} },
          { command: 'bad.cmd', args: {} },
        ],
        continue_on_error: false,
      },
      ok: false,
    });
    assert.equal(batchStopped.data.status, 'batch_failed');
    assert.equal(batchStopped.data.edit_session_id, session);
    assert.equal(batchStopped.data.stopped_at, 1);
    assert.equal(batchStopped.data.completed, 1);
    assert.equal(batchStopped.data.failed, 1);
    assert.equal(batchStopped.data.results.length, 2);
    assert.match(batchStopped.msg, /Batch stopped at step 1 \(bad\.cmd\)/);

    const batchContinued = await browserJob('batch', {
      data: {
        total: 2,
        completed: 1,
        failed: 1,
        results: [
          { index: 0, command: 'bad.cmd', ok: false, error: 'editor_error', message: 'boom' },
          { index: 1, command: 'document.inspect', ok: true, result: docSnapshot },
        ],
      },
    }, {
      args: ['--steps', JSON.stringify([{ command: 'bad.cmd' }, { command: 'document.inspect' }]), '--continue-on-error'],
      parameters: {
        steps: [
          { command: 'bad.cmd', args: {} },
          { command: 'document.inspect', args: {} },
        ],
        continue_on_error: true,
      },
      ok: false,
    });
    assert.equal(batchContinued.data.status, 'batch_failed');
    assert.equal(batchContinued.data.stopped_at, undefined);
    assert.equal(batchContinued.data.results.length, 2);

    assert.equal((await editor(['batch', session, '--steps', '[]'], false)).data.status, 'invalid_input');
    assert.equal((await editor(['batch', session, '--steps', '[{"command":""}]'], false)).data.status, 'invalid_input');
    assert.equal((await editor(['batch', session, '--steps', JSON.stringify(batchSteps), '--file', stepsFile], false)).data.status, 'invalid_input');
    assert.equal((await editor(['batch', session, '--file', join(directory, 'missing.json')], false)).data.status, 'invalid_input');
    assert.equal((await editor(['batch', session], false, { input: '' })).data.status, 'invalid_input');

    // Multi-slide thumbnail rendering streams PNG pages to disk without clearing unexported state.
    assert.equal((await browser('/browser/dirty', { client: CLIENT, dirty: true })).status, 200);
    const renderDir = join(directory, 'thumbs');
    const pendingRender = editor(['render', session, '--slides', '0,2-3', '--scale', '0.5', '--out-dir', renderDir]);
    let renderJob;
    const renderDeadline = performance.now() + 5_000;
    while (performance.now() < renderDeadline) {
      const { status, body } = await browser(`/browser/next?client=${CLIENT}`);
      assert.equal(status, 200, body.toString());
      ({ job: renderJob } = JSON.parse(body));
      if (renderJob) break;
      await delay(20);
    }
    assert.equal(renderJob?.action, 'render');
    assert.deepEqual(renderJob.slides, [0, 2, 3]);
    assert.equal(renderJob.scale, 0.5);
    for (const slide of renderJob.slides) {
      const png = Buffer.from(`png-slide-${slide}`);
      const uploaded = await browser('/browser/render-page', png, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Editor-Client': CLIENT,
          'X-Editor-Job': renderJob.id,
          'X-Editor-Slide': String(slide),
          'X-Editor-Meta': encodeURIComponent(JSON.stringify({ width: 960, height: 540 })),
        },
      });
      assert.equal(uploaded.status, 200, uploaded.body.toString());
    }
    // Overwriting an existing thumbnail in the same directory is refused.
    const dupUpload = await browser('/browser/render-page', Buffer.from('dup'), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Editor-Client': CLIENT,
        'X-Editor-Job': renderJob.id,
        'X-Editor-Slide': '0',
      },
    });
    assert.equal(dupUpload.status, 409);
    assert.equal((await browser('/browser/result', { client: CLIENT, id: renderJob.id, data: { rendered: 3 } })).status, 200);
    const rendered = (await pendingRender).data;
    assert.equal(rendered.out_dir, renderDir);
    assert.equal(rendered.total, 3);
    assert.deepEqual(rendered.slides.map((item) => item.slide), [0, 2, 3]);
    for (const item of rendered.slides) {
      assert.equal(item.width, 960);
      assert.equal(item.height, 540);
      assert.deepEqual(await readFile(item.path), Buffer.from(`png-slide-${item.slide}`));
    }
    assert.equal((await editor(['status', session])).data.has_unexported_changes, true);
    assert.equal((await browser('/browser/dirty', { client: CLIENT, dirty: false })).status, 200);

    for (const badArgs of [
      ['render', session, '--slides', ''],
      ['render', session, '--slides', '3-1'],
      ['render', session, '--slides', 'abc'],
      ['render', session, '--scale', '0'],
      ['render', session, '--scale', '10'],
    ]) {
      assert.equal((await editor(badArgs, false)).data.status, 'invalid_input');
    }
  });
});

test('browser rejects the wrong token, another origin and a second tab, and allows disconnect or explicit takeover', async (t) => {
  const { source, withEditor, editor } = await fixture(t);
  await withEditor(async ({ session, opened, browser }) => {
    const other = '2'.repeat(32);
    assert.equal((await browser('/document', undefined, { bearer: 'incorrect-token' })).status, 403);
    assert.equal((await browser('/font/fallback', undefined, { bearer: 'incorrect-token' })).status, 403);
    assert.equal((await browser('/document', undefined, { headers: { Origin: 'https://example.invalid' } })).status, 403);
    assert.equal((await browser('/document', undefined, { headers: { Host: 'localhost' } })).status, 403);
    assert.equal((await browser('/control/status', {})).status, 403);
    assert.equal((await browser('/browser/ready', { client: other }, { bearer: 'incorrect-token' })).status, 403);
    const malformedClient = `${CLIENT.slice(1)}\n`;
    assert.equal((await browser('/browser/ready', { client: malformedClient })).status, 400);
    assert.equal((await browser('/browser/ready', { client: CLIENT })).status, 200);
    assert.equal((await browser('/browser/ready', { client: CLIENT })).status, 200, 'the same tab can reload');
    assert.equal((await browser('/browser/ready', { client: other })).status, 409);
    assert.equal((await browser(`/browser/next?client=${other}`)).status, 409);
    const { status, body } = await browser(`/browser/next?client=${CLIENT}`);
    assert.equal(status, 200);
    assert.equal(JSON.parse(body).job, null);
    assert.equal((await editor(['status', session])).data.status, 'ready');
    assert.equal((await editor(['list'])).data.sessions[0].filename, basename(source));

    assert.equal((await browser('/browser/leave', { client: other })).status, 200);
    assert.equal((await browser('/browser/ready', { client: CLIENT })).status, 200, 'a stale tab cannot release the live tab');
    assert.equal((await browser('/browser/leave', { client: CLIENT })).status, 200);
    assert.equal((await editor(['status', session])).data.status, 'waiting_for_browser');
    assert.equal((await browser('/browser/ready', { client: other })).status, 200);
    assert.equal((await browser('/browser/ready', { client: CLIENT })).status, 409);
    const pending = browser(`/browser/next?client=${other}`);
    await delay(2300);
    assert.equal((await editor(['status', session])).data.status, 'ready', 'an open long poll keeps the tab connected');
    assert.equal(JSON.parse((await pending).body).job, null);
    const deadline = performance.now() + 4000;
    while ((await editor(['status', session])).data.status !== 'browser_disconnected' && performance.now() < deadline) {
      await delay(100);
    }
    assert.equal((await browser('/browser/ready', { client: CLIENT })).status, 200, 'a tab that stopped polling frees the session');
    assert.equal((await editor(['status', session])).data.url, opened.url);

    const activePoll = browser(`/browser/next?client=${CLIENT}`);
    await delay(100);
    assert.equal((await browser('/browser/ready', { client: other })).status, 409);
    assert.equal((await browser('/browser/ready', { client: other, takeover: true })).status, 200, 'explicit takeover switches active tab');
    assert.equal((await activePoll).status, 409, 'the displaced tab is notified immediately');
    assert.equal((await editor(['status', session])).data.status, 'ready');
  });
  assert.deepEqual((await editor(['list'])).data, { sessions: [] });
});

test('session retains synced snapshot across forced browser close and guards unexported close', async (t) => {
  const { directory, home, tmp, source, original, editor, withEditor } = await fixture(t);
  let closedSnapshotsDir;
  let lastSnapshotBytes;
  await withEditor(async ({ session, opened, browser, browserJob }) => {
    const initialStatus = (await editor(['status', session])).data;
    assert.equal(initialStatus.has_snapshot, false);
    assert.equal(initialStatus.snapshot_count, 0);
    assert.equal(initialStatus.has_unexported_changes, false);
    assert.deepEqual(await readdir(home), [], 'editor sessions must not pollute the user home directory');

    assert.equal((await browser('/browser/ready', { client: CLIENT })).status, 200);
    assert.equal((await browser('/browser/dirty', { client: CLIENT, dirty: true })).status, 200);
    assert.equal((await editor(['status', session])).data.has_unexported_changes, true);

    for (let version = 1; version <= 5; version++) {
      const snap = await browser('/browser/snapshot', Buffer.from(`snapshot version ${version}`), {
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Editor-Client': CLIENT,
        },
      });
      assert.equal(snap.status, 200);
    }

    const revised = Buffer.from('revised presentation bytes after user edits');
    const saved = await browser('/browser/snapshot', revised, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Editor-Client': CLIENT,
      },
    });
    assert.equal(saved.status, 200);
    const afterSnapshot = (await editor(['status', session])).data;
    assert.equal(afterSnapshot.has_snapshot, true);
    assert.equal(afterSnapshot.snapshot_count, 5);
    assert.equal(afterSnapshot.has_unexported_changes, true);

    const uid = process.geteuid?.();
    const snapshotsDir = join(tmp, uid === undefined ? 'iSlide' : `iSlide-${uid}`, 'editor-sessions', session, 'snapshots');
    closedSnapshotsDir = snapshotsDir;
    lastSnapshotBytes = revised;
    const snapshotFiles = (await readdir(snapshotsDir)).sort();
    assert.equal(snapshotFiles.length, 5, 'session retains at most 5 timestamped snapshots');
    for (const file of snapshotFiles) {
      assert.match(file, /^snapshot-\d{8}-\d{6}-\d{3}(?:-\d{2})?\.pptx$/);
    }

    // Simulate closing the browser tab without closing the editor session.
    assert.equal((await browser('/browser/log', {
      client: CLIENT,
      level: 'warn',
      event: 'client.slow_interaction',
      detail: { worst_frame_ms: 180 },
    })).status, 200);
    assert.equal((await browser('/browser/leave', { client: CLIENT })).status, 200);
    const detached = (await editor(['status', session])).data;
    assert.equal(detached.status, 'waiting_for_browser');
    assert.equal(detached.url, opened.url);
    assert.equal(detached.has_snapshot, true);
    assert.equal(detached.has_unexported_changes, true);

    // Closing without --force is blocked while unexported changes exist, and keeps the session alive.
    const blockedClose = await editor(['stop', session], false);
    assert.equal(blockedClose.data.status, 'unexported_changes');
    assert.equal((await editor(['status', session])).data.has_snapshot, true);

    // Reopening the session link restores the latest synced snapshot and signals unexported state.
    const restored = await browser('/document');
    assert.equal(restored.status, 200);
    assert.equal(restored.headers['x-has-unexported-changes'], '1');
    assert.deepEqual(restored.body, revised);
    assert.deepEqual(await readFile(source), original);

    // Offline snapshot export works without a connected browser and clears the unexported flag.
    const offlineOut = join(directory, 'exported', 'offline-revised.pptx');
    const offlineExport = (await editor(['export', session, '--out', offlineOut])).data;
    assert.equal(offlineExport.format, 'pptx');
    assert.equal(offlineExport.path, offlineOut);
    assert.equal(offlineExport.size_bytes, revised.length);
    assert.equal(offlineExport.source, 'snapshot');
    assert.deepEqual(await readFile(offlineOut), revised);
    assert.equal((await editor(['export', session, '--out', offlineOut], false)).data.status, 'invalid_input');
    assert.equal((await editor(['status', session])).data.has_unexported_changes, false);

    const nextTab = '2'.repeat(32);
    assert.equal((await browser('/browser/ready', { client: nextTab })).status, 200);
    assert.equal((await browser('/browser/snapshot', revised, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Editor-Client': CLIENT,
      },
    })).status, 409, 'stale tabs cannot overwrite the active tab snapshot');

    // When connected, `editor export` exports the live canvas via the browser and clears unexported changes.
    assert.equal((await browser('/browser/ready', { client: CLIENT, takeover: true })).status, 200);
    assert.equal((await browser('/browser/dirty', { client: CLIENT, dirty: true })).status, 200);
    const liveBytes = Buffer.from('live canvas pptx bytes');
    const liveOut = join(directory, 'exported', 'live-revised.pptx');
    const liveExport = (await browserJob('export', liveBytes, {
      jobAction: 'exec',
      args: ['--out', liveOut],
      parameters: { command: 'file.saveBytes', args: { format: 'pptx' }, save: true },
      ext: 'pptx',
      meta: { format: 'pptx' },
    })).data;
    assert.equal(liveExport.source, 'live');
    assert.equal(liveExport.path, liveOut);
    assert.equal(liveExport.size_bytes, liveBytes.length);
    assert.deepEqual(await readFile(liveOut), liveBytes);
    const afterExport = (await editor(['status', session])).data;
    assert.equal(afterExport.has_snapshot, true);
    assert.equal(afterExport.has_unexported_changes, false);
  });
  assert.deepEqual((await editor(['list'])).data, { sessions: [] });
  const retainedAfterClose = await readdir(closedSnapshotsDir);
  assert.equal(retainedAfterClose.length, 1, 'closing a session retains only the latest snapshot for recovery');
  assert.deepEqual(await readFile(join(closedSnapshotsDir, retainedAfterClose[0])), lastSnapshotBytes);

  // Diagnostic logs remain readable offline after `editor stop` and support --level / --tail filters.
  const closedSessionId = basename(join(closedSnapshotsDir, '..'));
  const allLogs = (await editor(['log', closedSessionId])).data;
  assert.equal(allLogs.edit_session_id, closedSessionId);
  assert.ok(allLogs.entries.some((e) => e.source === 'server' && e.event === 'server.started'));
  assert.ok(allLogs.entries.some((e) => e.source === 'server' && e.event === 'snapshot.saved'));
  assert.ok(allLogs.entries.some((e) => e.source === 'server' && e.event === 'server.stopped'));
  const warnLogs = (await editor(['log', closedSessionId, '--level', 'warn', '--tail', '5'])).data;
  assert.ok(warnLogs.entries.length >= 1);
  assert.ok(warnLogs.entries.every((e) => e.level === 'warn'));
  assert.ok(warnLogs.entries.some((e) => e.source === 'browser' && e.event === 'client.slow_interaction' && e.detail?.worst_frame_ms === 180));
  assert.equal((await editor(['log', closedSessionId, '--level', 'debug'], false)).data.status, 'invalid_input');
  assert.equal((await editor(['log', closedSessionId, '--tail', '0'], false)).data.status, 'invalid_input');

  // Verify --force closes a dirty session explicitly after user confirmation.
  const opened = (await editor(['start', source])).data;
  const url = new URL(opened.url);
  assert.match(url.hash, /^#session=[A-Za-z0-9_-]{43}$/);
  const token = new URLSearchParams(url.hash.slice(1)).get('session');
  const res = await new Promise((done, reject) => {
    const body = Buffer.from(JSON.stringify({ client: CLIENT }));
    const req = request({
      hostname: url.hostname,
      port: url.port,
      path: '/browser/ready',
      agent: false,
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': body.length },
    }, (r) => { r.resume(); r.once('end', () => done(r.statusCode)); });
    req.once('error', reject);
    req.end(body);
  });
  assert.equal(res, 200);
  const dirtyStatus = await new Promise((done, reject) => {
    const body = Buffer.from(JSON.stringify({ client: CLIENT, dirty: true }));
    const req = request({
      hostname: url.hostname,
      port: url.port,
      path: '/browser/dirty',
      agent: false,
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': body.length },
    }, (r) => { r.resume(); r.once('end', () => done(r.statusCode)); });
    req.once('error', reject);
    req.end(body);
  });
  assert.equal(dirtyStatus, 200);
  assert.equal((await editor(['stop', opened.edit_session_id], false)).data.status, 'unexported_changes');
  assert.equal((await editor(['stop', opened.edit_session_id, '--force'])).data.status, 'stopped');
  assert.deepEqual((await editor(['list'])).data, { sessions: [] });
});

test('close works without a browser, exec validates JSON args, and open rejects invalid PPTX paths', async (t) => {
  const { editor, withEditor, directory, source } = await fixture(t);
  let id;
  await withEditor(async ({ session, opened }) => {
    id = session;
    const reused = (await editor(['start', source])).data;
    assert.equal(reused.reused, true, 'starting the same file again reuses the live session');
    assert.equal(reused.edit_session_id, session);
    assert.equal(reused.url, opened.url);
    const separate = (await editor(['start', source, '--new'])).data;
    assert.equal(separate.reused, false);
    assert.notEqual(separate.edit_session_id, session);
    assert.equal((await editor(['stop', separate.edit_session_id])).data.status, 'stopped');
    assert.equal((await editor(['status', session])).data.status, 'waiting_for_browser');
    assert.equal((await editor(['exec', session, 'document.inspect'], false)).data.status, 'browser_needed');
    assert.equal((await editor(['exec', session, 'document.inspect', '--args', 'not-json'], false)).data.status, 'invalid_input');
    assert.equal((await editor(['exec', session, 'document.inspect', '--args', '[]'], false)).data.status, 'invalid_input');
  });
  assert.equal((await editor(['status', id], false)).data.status, 'not_found');
  const empty = join(directory, 'empty.pptx');
  const other = join(directory, 'other.txt');
  await Promise.all([writeFile(empty, ''), writeFile(other, 'not a .pptx')]);
  for (const path of [empty, other, join(directory, 'missing.pptx')]) {
    assert.equal((await editor(['start', path], false)).data.status, 'invalid_input');
  }
});

test('editor install uses official metadata and verifies mirrored bytes before activation', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'islide-install-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  copyInstalledSkill(directory);
  const zip = new AdmZip();
  const archiveDir = 'deckcraft-web-8.1.0';
  for (const name of ['deckcraft-web-abcd.js', 'deckcraft-web-ef01_bg.wasm', 'snippets/eframe/inline0.js']) {
    zip.addFile(`${archiveDir}/${name}`, Buffer.from('fixture'));
  }
  const bytes = zip.toBuffer();
  const digest = createHash('sha256').update(bytes).digest('hex');
  const source = `https://github.com/islide-team/deckcraft/releases/download/v8.1.0/${archiveDir}.zip`;
  const expected = `https://mirror.example.invalid/${source}`;
  const { DEPENDENCIES_ROOT, installedAssets } = await import(pathToFileURL(join(directory, 'scripts/editor/assets.mjs')));
  const { editorEngine, engineEntry } = await import(pathToFileURL(join(directory, 'scripts/editor/engine.mjs')));
  const { dispatchEditor } = await import(pathToFileURL(join(directory, 'scripts/commands/editor.mjs')));
  const installedRoot = async () => (await installedAssets(DEPENDENCIES_ROOT, engineEntry)).path;
  const prior = process.env.GITHUB_MIRROR;
  process.env.GITHUB_MIRROR = 'https://mirror.example.invalid/';
  t.after(() => { if (prior === undefined) delete process.env.GITHUB_MIRROR; else process.env.GITHUB_MIRROR = prior; });
  const calls = [];
  let body = Buffer.from(bytes);
  body[0] ^= 1;
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    if (url === 'https://github.com/islide-team/deckcraft/releases/latest/download/SHA256SUMS.txt') {
      return new Response(`${digest}  ${archiveDir}.zip\n`);
    }
    assert.equal(url, expected);
    return new Response(body);
  });
  await assert.rejects(editorEngine.ensureAssets(), /SHA-256 does not match/);
  assert.equal(await installedRoot(), null);
  body = bytes;
  const upgraded = await dispatchEditor('upgrade');
  assert.equal(upgraded.code, 0);
  assert.equal(upgraded.data.status, 'upgraded');
  assert.equal(upgraded.data.version, '8.1.0');
  const installed = { version: upgraded.data.version, path: upgraded.data.path };
  assert.equal(await installedRoot(), installed.path);
  assert.equal(await readFile(join(installed.path, 'snippets/eframe/inline0.js'), 'utf8'), 'fixture');
  const requestCount = calls.length;
  assert.deepEqual(await editorEngine.ensureAssets(), installed);
  assert.equal(calls.length, requestCount);
  const upToDate = await dispatchEditor('upgrade');
  assert.equal(upToDate.code, 0);
  assert.deepEqual(upToDate.data, { status: 'up_to_date', ...installed });
  assert.equal(calls.length, requestCount + 1);
  assert.equal(calls.filter((url) => url === expected).length, 2);
});

test('fallback font packer merges multi-file regular and bold fonts into a cached TTC', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'islide-font-pack-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { packFontSources } = await import(pathToFileURL(join(import.meta.dirname, '../skills/islide/scripts/editor/fonts.mjs')));

  function buildNameTable(psName) {
    const str = Buffer.from(psName, 'ascii');
    const buf = Buffer.alloc(6 + 12 + str.length);
    buf.writeUInt16BE(0, 0);
    buf.writeUInt16BE(1, 2);
    buf.writeUInt16BE(18, 4);
    buf.writeUInt16BE(1, 6);
    buf.writeUInt16BE(0, 8);
    buf.writeUInt16BE(0, 10);
    buf.writeUInt16BE(6, 12);
    buf.writeUInt16BE(str.length, 14);
    buf.writeUInt16BE(0, 16);
    str.copy(buf, 18);
    return buf;
  }

  function buildSfnt(psName) {
    const nameTable = buildNameTable(psName);
    const padLen = Math.ceil(nameTable.length / 4) * 4;
    const header = Buffer.alloc(12 + 16);
    header.writeUInt32BE(0x00010000, 0);
    header.writeUInt16BE(1, 4);
    header.write('name', 12, 'ascii');
    header.writeUInt32BE(28, 20);
    header.writeUInt32BE(nameTable.length, 24);
    return Buffer.concat([header, nameTable, Buffer.alloc(padLen - nameTable.length)]);
  }

  function buildTtc(psNames) {
    const headers = [];
    const tables = [];
    let offset = 12 + psNames.length * 4;
    const faceOffsets = [];
    for (const psName of psNames) {
      faceOffsets.push(offset);
      offset += 12 + 16;
      tables.push(buildNameTable(psName));
    }
    let dataAt = offset;
    for (let i = 0; i < psNames.length; i++) {
      const h = Buffer.alloc(12 + 16);
      h.writeUInt32BE(0x00010000, 0);
      h.writeUInt16BE(1, 4);
      h.write('name', 12, 'ascii');
      h.writeUInt32BE(dataAt, 20);
      h.writeUInt32BE(tables[i].length, 24);
      headers.push(h);
      dataAt += Math.ceil(tables[i].length / 4) * 4;
    }
    const out = Buffer.alloc(dataAt);
    out.write('ttcf', 0, 'ascii');
    out.writeUInt32BE(0x00010000, 4);
    out.writeUInt32BE(psNames.length, 8);
    faceOffsets.forEach((pos, i) => out.writeUInt32BE(pos, 12 + i * 4));
    headers.forEach((h, i) => h.copy(out, faceOffsets[i]));
    let writeAt = offset;
    for (const tbl of tables) {
      tbl.copy(out, writeAt);
      writeAt += Math.ceil(tbl.length / 4) * 4;
    }
    return out;
  }

  const msyh = join(directory, 'msyh.ttc');
  const msyhbd = join(directory, 'msyhbd.ttc');
  const deng = join(directory, 'Deng.ttf');
  const dengb = join(directory, 'Dengb.ttf');
  await Promise.all([
    writeFile(msyh, buildTtc(['MicrosoftYaHei', 'MicrosoftYaHeiUI'])),
    writeFile(msyhbd, buildTtc(['MicrosoftYaHei-Bold', 'MicrosoftYaHeiUI-Bold'])),
    writeFile(deng, buildSfnt('DengXian')),
    writeFile(dengb, buildSfnt('DengXian-Bold')),
  ]);

  const yahei = await packFontSources([
    { path: msyh, faces: ['MicrosoftYaHei'] },
    { path: msyhbd, faces: ['MicrosoftYaHei-Bold'], optional: true },
  ]);
  assert.ok(yahei?.path);
  const yaheiBytes = await readFile(yahei.path);
  assert.equal(yaheiBytes.toString('ascii', 0, 4), 'ttcf');
  assert.equal(yaheiBytes.readUInt32BE(8), 2);
  assert.ok(yaheiBytes.includes(Buffer.from('MicrosoftYaHei-Bold')));
  assert.ok(!yaheiBytes.includes(Buffer.from('MicrosoftYaHeiUI')));

  // Second call hits the disk cache directly.
  const yaheiCached = await packFontSources([
    { path: msyh, faces: ['MicrosoftYaHei'] },
    { path: msyhbd, faces: ['MicrosoftYaHei-Bold'], optional: true },
  ]);
  assert.equal(yaheiCached.path, yahei.path);

  // Two standalone TTFs merge into a 2-face TTC.
  const dengPacked = await packFontSources([
    { path: deng },
    { path: dengb, optional: true },
  ], { useCache: false });
  assert.ok(dengPacked?.bytes);
  assert.equal(dengPacked.bytes.readUInt32BE(8), 2);

  // Missing optional bold falls back cleanly to regular only.
  const missingBold = await packFontSources([
    { path: deng },
    { path: join(directory, 'missing-bold.ttf'), optional: true },
  ], { useCache: false });
  assert.deepEqual(missingBold, { path: deng });
});
