import { realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { InvalidInput } from './api/client.mjs';
import { DEFAULT_WAIT_SECONDS, dispatchSession, MAX_WAIT_SECONDS } from './commands/session.mjs';
import { readSkillVersion } from './skill.mjs';

const SESSION_ID = ['session_id', 'SESSION_ID'];
const EDIT_ID = ['edit_session_id', 'EDIT_SESSION_ID'];
const WAIT = {
  type: 'string',
  metavar: 'SECONDS',
  description: `SECONDS; default ${DEFAULT_WAIT_SECONDS}, maximum ${MAX_WAIT_SECONDS}, 0 checks once`,
};

const groups = {
  session: {
    description: 'Manage template-selection sessions',
    run: dispatchSession,
    commands: {
      create: {
        description: 'Create a session',
        options: {
          'content-id': { type: 'string', description: 'Optional iSlide content ID' },
          query: { type: 'string', description: 'Optional template-search keywords' },
        },
      },
      wait: {
        description: 'Check session status',
        args: [SESSION_ID],
        options: { wait: WAIT },
      },
      fetch: {
        description: 'Retrieve a design and optional source PPTX',
        args: [SESSION_ID],
        options: { wait: WAIT },
      },
      cancel: {
        description: 'Cancel a pending session',
        args: [SESSION_ID],
      },
    },
  },
  editor: {
    description: 'Manage live presentation editing sessions',
    run: async (action, args) => (await import('./commands/editor.mjs')).dispatchEditor(action, args),
    commands: {
      start: {
        description: 'Start (or reuse the live session for) a PPTX and return the URL to open in a browser',
        args: [['path', 'PPTX']],
        options: {
          new: { type: 'boolean', description: 'Start a separate session even if one is live for the same file' },
        },
      },
      upgrade: { description: 'Check for and update to the latest Web editor dependencies' },
      status: { description: 'Check whether the browser is connected', args: [EDIT_ID] },
      list: { description: 'List live editing sessions with their page URLs' },
      help: {
        description: 'List native editor RPC methods and commands with parameter schemas',
        args: [EDIT_ID],
        options: {
          filter: { type: 'string', metavar: 'TEXT', description: 'Optional substring to filter command IDs or descriptions' },
          groups: { type: 'boolean', description: 'Return only command namespace counts and RPC methods' },
        },
        example: 'islide editor help <EDIT_SESSION_ID> --filter shape.',
      },
      exec: {
        description: 'Execute a single native editor RPC method or command (binary outputs save to a new file)',
        args: [EDIT_ID, ['command', 'COMMAND']],
        options: {
          args: { type: 'string', metavar: 'JSON', description: "Optional JSON object of command parameters, or '-' to read from stdin" },
          out: { type: 'string', metavar: 'PATH', description: 'Optional destination path for binary output (refuses to overwrite)' },
        },
        example: 'islide editor exec <EDIT_SESSION_ID> document.inspect',
      },
      batch: {
        description: 'Execute a sequence of JSON editor commands in one round-trip (reads stdin when piped)',
        args: [EDIT_ID],
        options: {
          steps: { type: 'string', metavar: 'JSON', description: 'Inline JSON array of {command, args?} steps' },
          file: { type: 'string', metavar: 'PATH', description: "Path to a JSON array file of steps, or '-' to read from stdin" },
          'continue-on-error': { type: 'boolean', description: 'Continue remaining steps after a failure instead of stopping' },
        },
        example: 'islide editor batch <EDIT_SESSION_ID> --file - <<\'EOF\'\n[{"command":"document.inspect"},{"command":"slide.inspect","args":{"index":0}}]\nEOF',
      },
      export: {
        description: 'Export the presentation as a new PPTX (live canvas when connected, or latest synced snapshot)',
        args: [EDIT_ID],
        options: {
          out: { type: 'string', metavar: 'PATH', description: 'Optional destination path for exported PPTX (refuses to overwrite)' },
        },
      },
      render: {
        description: 'Render one, multiple, or all slides to PNG thumbnails for visual inspection',
        args: [EDIT_ID],
        options: {
          slides: { type: 'string', metavar: 'SPEC', description: 'Optional 0-based slide indices or ranges (e.g. 0,2-4); defaults to all slides' },
          scale: { type: 'string', metavar: 'NUM', description: 'Optional render scale factor between 0.25 and 4' },
          'out-dir': { type: 'string', metavar: 'DIR', description: 'Optional destination directory for PNG files (refuses to overwrite)' },
        },
        example: 'islide editor render <EDIT_SESSION_ID> --slides 0,2-4',
      },
      stop: {
        description: 'Stop the local Web editor server (blocks if unexported changes exist unless --force)',
        args: [EDIT_ID],
        options: {
          force: { type: 'boolean', description: 'Force stopping even when unexported changes exist' },
        },
      },
      log: {
        description: 'Read structured diagnostic logs for an editor session (works even after the server stops)',
        args: [EDIT_ID],
        options: {
          tail: { type: 'string', metavar: 'N', description: 'Number of most recent entries to return (1-500, default 50)' },
          level: { type: 'string', metavar: 'LEVEL', description: 'Optional level filter: info, warn, or error' },
        },
        example: 'islide editor log <EDIT_SESSION_ID> --tail 50',
      },
    },
  },
};

const isHelp = (args) => args.length === 1 && (args[0] === '-h' || args[0] === '--help');
const invalid = () => new InvalidInput();

function help(group, action) {
  if (!group) {
    return [
      'Usage: islide [--help] [--version] COMMAND',
      'Select iSlide templates and open live presentations.',
      '',
      'Commands:',
      ...Object.entries(groups).map(([name, value]) => `  ${name.padEnd(10)} ${value.description}`),
      '',
      "Run 'islide COMMAND --help' for command-specific help.",
    ].join('\n');
  }
  const { description, commands } = groups[group];
  if (!action) {
    return [
      `Usage: islide ${group} COMMAND [--help]`,
      description,
      '',
      'Commands:',
      ...Object.entries(commands).map(([name, spec]) => `  ${name.padEnd(10)} ${spec.description}`),
    ].join('\n');
  }
  const { description: title, args = [], options = {}, example } = commands[action];
  const flags = Object.entries(options).map(([flag, option]) => (
    `[${option.type === 'boolean' ? `--${flag}` : `--${flag} ${option.metavar ?? 'VALUE'}`}]`
  ));
  return [
    ['Usage: islide', group, action, ...args.map(([, metavar]) => metavar), ...flags, '[--help]'].join(' '),
    title,
    ...Object.entries(options).map(([flag, value]) => `  --${flag}: ${value.description}`),
    ...(example ? [`Example: ${example}`] : []),
  ].join('\n');
}

function parse(argv) {
  const [group, action, ...rest] = argv;
  if (isHelp(argv)) return { text: help() };
  if (argv.length === 1 && group === '--version') return { version: true };
  if (!Object.hasOwn(groups, group)) throw invalid();
  if (isHelp(argv.slice(1))) return { text: help(group) };
  const { commands, run } = groups[group];
  if (!Object.hasOwn(commands, action)) throw invalid();
  if (isHelp(rest)) return { text: help(group, action) };
  const { args: positions = [], options: fields = {} } = commands[action];
  const options = Object.fromEntries(
    Object.entries(fields).map(([key, { description, metavar, ...option }]) => [key, option]),
  );
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options, allowPositionals: true });
  } catch {
    throw invalid();
  }
  const { values, positionals } = parsed;
  if (positionals.length !== positions.length) throw invalid();
  return {
    group,
    action,
    run,
    values: Object.fromEntries([
      ...Object.entries(values).map(([key, value]) => [key.replaceAll('-', '_'), value]),
      ...positions.map(([key], index) => [key, positionals[index]]),
    ]),
  };
}

async function main(argv) {
  const abort = new AbortController();
  const onSignal = () => abort.abort();
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    const command = parse(argv);
    if (command.version || command.text) {
      console.log(command.version ? `islide ${readSkillVersion()}` : command.text);
      return 0;
    }
    const result = await command.run(command.action, { ...command.values, signal: abort.signal });
    console.log(JSON.stringify(result));
    return result.code === 0 ? 0 : 1;
  } catch (error) {
    const known = error?.code === -1 || error?.code === -2;
    console.log(JSON.stringify({
      code: known ? error.code : -1,
      msg: known ? error.message : abort.signal.aborted ? 'Operation interrupted' : 'Unable to complete the operation',
      data: null,
    }));
    return 1;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

const entry = process.argv[1];
if (entry && realpathSync(entry) === import.meta.filename) {
  if (Number(process.versions.node.split('.')[0]) < 22) {
    console.log('{"code":-2,"msg":"Node.js 22 or newer is required","data":null}');
    process.exitCode = 1;
  } else {
    process.exitCode = await main(process.argv.slice(2));
  }
}
