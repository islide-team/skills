import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import AdmZip from 'adm-zip';

import { copySkill, isolatedEnv } from './cli-helpers.mjs';
import { buildEntries, readSkill, writeArtifacts } from '../tools/release.mjs';

const root = join(import.meta.dirname, '..');
const skill = join(root, 'skills', 'islide');
const release = join(root, 'tools', 'release.mjs');
const cli = 'islide/scripts/islide.mjs';
const publicMembers = globSync('**/*', {
  cwd: skill,
  withFileTypes: true,
  exclude: ['**/*.test.*', '**/node_modules/**', '**/tests/**', 'assets/editor/dependencies/**'],
}).filter((entry) => entry.isFile()).map((entry) =>
  relative(skill, join(entry.parentPath, entry.name)).split(sep).join('/'),
).sort();

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'islide-package-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    env: isolatedEnv({ ISLIDE_AGENT_BASE_URL: 'not-an-https-url' }),
    timeout: 10_000,
  });
  if (result.error) throw result.error;
  return result;
}

test('standard ZIP contains the public Skill and runs after extraction', (t) => {
  const dir = sandbox(t);
  const version = readSkill().metadata.version;
  const result = run(dir, release, '--out', 'output', '--release-tag', `v${version}`);
  assert.equal(result.status, 0, result.stderr);
  const output = join(dir, 'output');
  assert.deepEqual(readdirSync(output), ['skills.zip']);
  const archive = new AdmZip(join(output, 'skills.zip'));
  assert.deepEqual(
    archive.getEntries().map(({ entryName }) => entryName).sort(),
    publicMembers.map((name) => `islide/${name}`).sort(),
  );
  for (const name of publicMembers) {
    assert.deepEqual(archive.readFile(`islide/${name}`), readFileSync(join(skill, name)), name);
  }
  const committed = Number(spawnSync('git', ['log', '-1', '--format=%ct'], { cwd: root, encoding: 'utf8' }).stdout) * 1000;
  for (const { entryName, header: { timeval: dos } } of archive.getEntries()) {
    const stamp = Date.UTC((dos >>> 25) + 1980, ((dos >>> 21) & 0xf) - 1, (dos >>> 16) & 0x1f,
      (dos >>> 11) & 0x1f, (dos >>> 5) & 0x3f, (dos & 0x1f) * 2);
    assert.equal(stamp, committed - (committed % 2000), `${entryName} must carry the UTC commit time`);
  }

  const extracted = join(dir, 'extracted');
  mkdirSync(extracted);
  archive.extractAllTo(extracted);
  const installed = join(extracted, cli);
  const help = run(dir, installed, '--help');
  assert.equal(help.status, 0, help.stderr);
  for (const group of ['session', 'editor']) {
    assert.match(help.stdout, new RegExp(`\\b${group}\\b`));
  }
  const editorHelp = run(dir, installed, 'editor', '--help');
  assert.equal(editorHelp.status, 0, editorHelp.stderr);
  for (const action of ['start', 'status', 'list', 'help', 'exec', 'stop', 'log']) {
    assert.match(editorHelp.stdout, new RegExp(`\\b${action}\\b`));
  }
  const invalid = run(dir, installed, 'editor', 'exec');
  assert.equal(invalid.status, 1);
  assert.equal(JSON.parse(invalid.stdout).code, -2);

  const installedVersion = run(dir, installed, '--version');
  assert.equal(installedVersion.status, 0, installedVersion.stderr);
  assert.equal(installedVersion.stdout, `islide ${version}\n`);

  const skillURL = pathToFileURL(realpathSync(join(extracted, 'islide')) + sep).href;
  const modules = publicMembers.filter((name) => name.endsWith('.mjs'));
  const dependencyCheck = run(dir, '--input-type=module', '--eval', `
    import { registerHooks } from 'node:module';
    const root = ${JSON.stringify(skillURL)};
    registerHooks({ resolve(specifier, context, nextResolve) {
      if (!context.parentURL?.startsWith(root) || specifier.startsWith('node:')) {
        return nextResolve(specifier, context);
      }
      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const resolved = nextResolve(specifier, context);
        if (resolved.url.startsWith(root)) return resolved;
      }
      throw new Error('Skill dependency must be built in or packaged: ' + specifier);
    }});
    for (const member of ${JSON.stringify(modules)}) await import(new URL(member, root));
  `);
  assert.equal(dependencyCheck.status, 0, dependencyCheck.stderr);

  rmSync(join(extracted, 'islide', 'SKILL.md'));
  const missing = run(dir, installed, '--version');
  assert.equal(missing.status, 1);
  assert.match(JSON.parse(missing.stdout).msg, /Cannot read the installed SKILL\.md/);
  assert.equal(run(dir, installed, '--help').status, 0);
});

test('shared build packs new subdirectories but skips local files', (t) => {
  const copy = join(sandbox(t), 'islide');
  copySkill(skill, copy);
  const extra = 'scripts/commands/local/added.mjs';
  mkdirSync(join(copy, 'scripts/commands/local'));
  for (const dir of [
    'node_modules/pkg',
    'tests',
    'scripts/tests',
    'assets/editor/dependencies',
  ]) {
    mkdirSync(join(copy, dir), { recursive: true });
  }
  writeFileSync(join(copy, extra), 'export {};\n');
  for (const member of [
    '.env',
    'scripts/.private.mjs',
    'scripts/local.test.mjs',
    'node_modules/pkg/index.js',
    'tests/local.mjs',
    'scripts/tests/helper.mjs',
    'assets/editor/dependencies/deckcraft-web-abcd.js',
  ]) {
    writeFileSync(join(copy, member), 'must not ship\n');
  }
  const entries = buildEntries(copy);
  assert.deepEqual([...entries.keys()].sort(), [...publicMembers, extra].sort());
  assert.deepEqual(entries.get('SKILL.md'), readFileSync(join(copy, 'SKILL.md')));
});

test('shared build rejects symlinked files and source directories', { skip: process.platform === 'win32' }, (t) => {
  const dir = sandbox(t);
  const copy = join(dir, 'islide');
  copySkill(skill, copy);
  const linkedFile = join(copy, 'scripts/another.mjs');
  symlinkSync(join(skill, 'scripts/islide.mjs'), linkedFile);
  assert.throws(() => buildEntries(copy), /symlink: scripts\/another\.mjs/);
  rmSync(linkedFile);
  const linkedDir = join(copy, 'scripts/editor');
  rmSync(linkedDir, { recursive: true });
  symlinkSync(join(skill, 'scripts/editor'), linkedDir, 'dir');
  assert.throws(() => buildEntries(copy), /symlink: scripts\/editor/);
});

test('build rejects metadata the CLI could not read', (t) => {
  const copy = join(sandbox(t), 'islide');
  mkdirSync(copy);
  const file = join(copy, 'SKILL.md');
  const original = readFileSync(join(skill, 'SKILL.md'), 'utf8');
  const version = readSkill().metadata.version;
  const line = `  version: "${version}"`;
  writeFileSync(file, original.replace(line, `  version: '${version}'`));
  assert.throws(() => readSkill(copy), /metadata\.version must use the form/);
  writeFileSync(file, original.replace(line, `${line}\n${line}`));
  assert.throws(() => readSkill(copy), /keys must be unique/i);
});

test('release tag mismatch fails without creating output', (t) => {
  const dir = sandbox(t);
  const out = join(dir, 'output');
  const version = readSkill().metadata.version;
  const result = run(dir, release, '--out', out, '--release-tag', `v${version}-rc.1`);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(`expected v${version}`), result.stderr);
  assert.equal(existsSync(out), false);
});

test('build refuses to overwrite an existing ZIP', (t) => {
  const dir = sandbox(t);
  const output = join(dir, 'skills.zip');
  const original = Buffer.from('existing build\n');
  writeFileSync(output, original);
  const result = run(dir, release, '--out', dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing to overwrite/);
  assert.deepEqual(readFileSync(output), original);
  assert.deepEqual(readdirSync(dir), ['skills.zip']);
});

test('writeArtifacts refuses overwrite and publishes multi-file bundles atomically', (t) => {
  const dir = sandbox(t);
  const existing = join(dir, 'second.bin');
  writeFileSync(existing, Buffer.from('keep'));
  assert.throws(
    () => writeArtifacts(dir, new Map([['first.bin', Buffer.from('new')], ['second.bin', Buffer.from('overwrite')]])),
    /refusing to overwrite/,
  );
  assert.equal(existsSync(join(dir, 'first.bin')), false);
  assert.deepEqual(readFileSync(existing), Buffer.from('keep'));
});
