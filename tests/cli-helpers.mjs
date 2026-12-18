import { execFile, spawn } from 'node:child_process';
import { cpSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const cli = process.env.ISLIDE_TEST_CLI ? resolve(process.env.ISLIDE_TEST_CLI)
  : fileURLToPath(new URL('../skills/islide/scripts/islide.mjs', import.meta.url));

export function copySkill(source, target) {
  const dependencyRoot = resolve(source, 'assets/editor/dependencies');
  cpSync(source, target, { recursive: true, filter: path => resolve(path) !== dependencyRoot });
}

export function copyInstalledSkill(target) {
  copySkill(resolve(dirname(cli), '..'), target);
}

export function isolatedEnv(overrides) {
  return { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), ...overrides };
}

const exec = promisify(execFile);

export async function runCli(args, options = {}, entry = cli) {
  if (options.input !== undefined) {
    const { input, timeout = 20_000, ...spawnOptions } = options;
    return new Promise((done, reject) => {
      const child = spawn(process.execPath, [entry, ...args], { ...spawnOptions, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('CLI timed out'));
      }, timeout);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.once('error', (error) => { clearTimeout(timer); reject(error); });
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        if (signal || typeof code !== 'number') reject(new Error(`CLI terminated by signal ${signal}`));
        else done({ stdout, stderr, exitCode: code });
      });
      child.stdin.end(input);
    });
  }
  try {
    return { ...await exec(process.execPath, [entry, ...args], options), exitCode: 0 };
  } catch (error) {
    if (typeof error.code !== 'number' || error.signal || error.killed) throw error;
    return { ...error, exitCode: error.code };
  }
}
