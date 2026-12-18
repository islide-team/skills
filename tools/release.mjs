import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import AdmZip from 'adm-zip';
import { Document, Scalar, parse } from 'yaml';

import { canonicalSkillVersion, skillFrontmatter } from '../skills/islide/scripts/skill.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SKILL_DIR = join(ROOT, 'skills', 'islide');
const ALLOWED_FIELDS = new Set(['name', 'description', 'compatibility', 'metadata']);
const LOCAL_DIRS = new Set(['node_modules', 'tests', 'assets/editor/dependencies']);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function requireDirectory(path, label) {
  if (!lstatSync(path).isDirectory()) {
    throw new Error(`Expected a non-symlink source directory: ${label}`);
  }
}

function requireSkillDirectory(skillDir) {
  if (skillDir === SKILL_DIR) requireDirectory(join(ROOT, 'skills'), 'skills');
  requireDirectory(skillDir, basename(skillDir));
}

function readMember(skillDir, name) {
  const path = join(skillDir, name);
  if (!lstatSync(path).isFile()) {
    throw new Error(`Expected a regular, non-symlink source file: ${name}`);
  }
  return readFileSync(path);
}

export const isMapping = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

export function requireText(fields, key, limit) {
  if (!hasText(fields[key]) || [...fields[key]].length > limit) {
    throw new Error(`${key} must be a non-empty string of at most ${limit} characters`);
  }
}

export function splitSkillDocument(source) {
  // latin1 keeps string offsets equal to byte offsets, preserving the Markdown body verbatim.
  const match = /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(source.toString('latin1'));
  if (!match || match.index !== 0) {
    throw new Error('SKILL.md must have delimited YAML frontmatter');
  }
  const newline = source[3] === 0x0d ? '\r\n' : '\n';
  const frontmatter = Buffer.from(match[1], 'latin1').toString('utf8');
  const header = parse(frontmatter, { stringKeys: true, maxAliasCount: 0 });
  return { header, body: source.subarray(match[0].length), newline };
}

export function renderSkillDocument(header, body, newline = '\n') {
  // The bundled CLI reads metadata.version with a regex expecting double quotes.
  const doc = new Document(header);
  doc.getIn(['metadata', 'version'], true).type = Scalar.QUOTE_DOUBLE;
  const rendered = doc.toString({ lineWidth: 0 }).replaceAll('\n', newline);
  return Buffer.concat([Buffer.from(`---${newline}${rendered}---${newline}`), body]);
}

function parseSkill(source, skillName) {
  const { header } = splitSkillDocument(source);
  if (!isMapping(header) || header.name !== skillName) {
    throw new Error('SKILL.md name must match its skill directory');
  }
  if (Object.keys(header).some((key) => !ALLOWED_FIELDS.has(key))) {
    throw new Error('Unexpected fields in the shared SKILL.md frontmatter');
  }
  requireText(header, 'description', 1024);
  if (Object.hasOwn(header, 'compatibility')) requireText(header, 'compatibility', 500);
  const { metadata } = header;
  if (!isMapping(metadata) || Object.keys(metadata).sort().join(',') !== 'author,version') {
    throw new Error('Shared SKILL.md metadata must contain only author and version');
  }
  if (!hasText(metadata.author)) throw new Error('metadata.author must be a non-empty string');
  // The bundled CLI reads the version with its own lightweight parser; both readings must agree.
  const cliVersion = canonicalSkillVersion(skillFrontmatter(utf8.decode(source)));
  if (typeof metadata.version !== 'string' || cliVersion !== metadata.version) {
    throw new Error('metadata.version must use the form `  version: "X.Y.Z"`');
  }
  return header;
}

export function readSkill(skillDir = SKILL_DIR) {
  requireSkillDirectory(skillDir);
  return parseSkill(readMember(skillDir, 'SKILL.md'), basename(skillDir));
}

export function buildEntries(skillDir = SKILL_DIR, releaseTag) {
  const { metadata } = readSkill(skillDir);
  const expectedTag = `v${metadata.version}`;
  if (releaseTag !== undefined && releaseTag !== expectedTag) {
    throw new Error(`Release tag must match metadata.version: expected ${expectedTag}`);
  }

  const entries = new Map();
  function walk(prefix = '') {
    for (const name of readdirSync(join(skillDir, prefix)).sort()) {
      if (name.startsWith('.') || /\.test\.[^.]+$/.test(name)) continue;
      if (name.includes('\\')) throw new Error(`Invalid source filename: ${name}`);
      const entry = prefix ? `${prefix}/${name}` : name;
      if (LOCAL_DIRS.has(name) || LOCAL_DIRS.has(entry)) continue;
      const info = lstatSync(join(skillDir, entry));
      if (info.isDirectory()) walk(entry);
      else if (info.isSymbolicLink()) throw new Error(`Refusing to package a symlink: ${entry}`);
      else entries.set(entry, readMember(skillDir, entry));
    }
  }
  walk();
  return entries;
}

function git(...args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

export function commitTime() {
  const seconds = Number(git('log', '-1', '--format=%ct', 'HEAD'));
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new Error('Cannot resolve the Git commit time; build from a Git checkout');
  }
  return new Date(seconds * 1000);
}

// ZIP stores zone-less DOS time; encoding UTC fields keeps the bytes independent of the build machine.
function dosTime(date) {
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  return ((day << 16) | time) >>> 0;
}

// Every member carries the commit time; deflate output still depends on the Node.js zlib build.
export function createZipBuffer(entries, { prefix = '', mtime = commitTime() } = {}) {
  const archive = new AdmZip();
  const timeval = dosTime(mtime);
  for (const name of [...entries.keys()].sort()) {
    archive.addFile(`${prefix}${name}`, entries.get(name)).header.timeval = timeval;
  }
  return archive.toBuffer();
}

// Writes every artifact or none: an existing file is never overwritten, and a failure removes
// whatever this call already created.
export function writeArtifacts(outputDir, artifacts) {
  mkdirSync(outputDir, { recursive: true });
  const created = [];
  try {
    for (const [member, contents] of artifacts) {
      const path = join(outputDir, member);
      try {
        writeFileSync(path, contents, { flag: 'wx' });
      } catch (error) {
        if (error.code === 'EEXIST') throw new Error(`refusing to overwrite ${path}`);
        created.push(path);
        throw error;
      }
      created.push(path);
    }
  } catch (error) {
    for (const path of created) rmSync(path, { force: true });
    throw error;
  }
}

// Default build outputs are keyed by the short commit so builds of different commits never collide.
export function defaultOutputDir(kind) {
  const commit = git('rev-parse', '--short', 'HEAD');
  if (!commit) throw new Error('Cannot resolve the Git commit; specify --out explicitly');
  return join(ROOT, 'dist', kind, commit);
}

function packageSkill(outputDir, releaseTag) {
  const entries = buildEntries(SKILL_DIR, releaseTag);
  const zip = createZipBuffer(entries, { prefix: `${basename(SKILL_DIR)}/` });
  writeArtifacts(outputDir, new Map([['skills.zip', zip]]));
  return join(outputDir, 'skills.zip');
}

function main() {
  const { values } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      out: { type: 'string' },
      'release-tag': { type: 'string' },
    },
  });
  if (values.help) {
    console.log(`Usage: node tools/release.mjs [--out <directory>] [--release-tag vX.Y.Z]

Build the public Skill ZIP (default output directory: dist/skills/<short-commit>).`);
    return;
  }
  const outputDir = values.out === undefined ? defaultOutputDir('skills') : resolve(values.out);
  console.log(packageSkill(outputDir, values['release-tag']));
}

const entry = process.argv[1];
if (entry && realpathSync(entry) === import.meta.filename) {
  try {
    main();
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exitCode = 1;
  }
}
