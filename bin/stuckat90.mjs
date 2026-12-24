#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { check } from '../src/check.mjs';
import { asFolder, checkFolder, serveFolder, writeFixes } from '../src/folder.mjs';
import { HOSTS } from '../src/hosts.mjs';
import { clean, toText } from '../src/report.mjs';
import { LANGS, ui } from '../src/text.mjs';

const HELP = `stuckat90 - why won't my web game load?

  stuckat90 <url>            check a game that is already online
  stuckat90 <folder>         check an export before you upload it
  stuckat90 --serve          open a local page with a box to paste the URL in

Options
  --host <name>   write the fix for this host: ${Object.keys(HOSTS).join(', ')}
  --lang <lang>   ${LANGS.join(' or ')} (default: your system language)
  --json          print the raw report
  --write         with a folder: save the host's settings file next to index.html
  --play          with a folder: check it, then serve it with the right headers
  --port <n>      port for --serve and --play (default 9090)
  --allow-private let --serve check localhost and private addresses

Exit code: 0 nothing stops the game, 1 something does, 2 wrong usage
`;

function usage(message) {
  process.stderr.write(`${message}\n\n${HELP}`);
  process.exit(2);
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      host: { type: 'string' }, lang: { type: 'string' }, json: { type: 'boolean' }, serve: { type: 'boolean' },
      port: { type: 'string' }, 'allow-private': { type: 'boolean' }, write: { type: 'boolean' }, play: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
} catch (error) {
  usage(error.message);
}
const { values: opt, positionals } = args;
if (opt.help) {
  process.stdout.write(HELP);
  process.exit(0);
}
if (opt.host && !Object.hasOwn(HOSTS, opt.host)) usage(`Unknown host "${opt.host}".`);
if (opt.lang && !LANGS.includes(opt.lang)) usage(`Unknown language "${opt.lang}".`);
const system = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale;
const lang = opt.lang ?? (/^zh/i.test(system) ? 'zh-TW' : 'en');

const port = Number(opt.port ?? 9090);
if (!Number.isInteger(port) || port < 0 || port > 65535) usage('--port needs a number from 0 to 65535.');
const color = process.stdout.isTTY && !process.env.NO_COLOR;

if (opt.serve) {
  const { serve } = await import('../src/serve.mjs');
  const server = await serve({ port, allowPrivate: opt['allow-private'] });
  process.stdout.write(`http://localhost:${server.address().port}\n`);
} else {
  if (positionals.length !== 1) usage('Give me one URL or one folder.');
  try {
    const folder = await asFolder(positionals[0]);
    if (folder) await runFolder(folder);
    else await runUrl(positionals[0]);
  } catch (error) {
    if (error.code === 'NO_FOLDER') usage(ui(lang, 'noFolder'));
    if (error.code !== 'BAD_URL') throw error;
    usage(ui(lang, 'badUrl'));
  }
}

async function runUrl(url) {
  if (opt.write || opt.play) usage('--write and --play need a folder, not a URL.');
  // The person at the keyboard typed this address, so a local one is fine.
  print(await check(url, { host: opt.host, trustTypedHost: true }));
}

async function runFolder(folder) {
  if (opt.write && !opt.host) usage('--write needs --host.');
  if (opt.json && (opt.write || opt.play)) usage('--json only checks. Leave out --write and --play.');
  const report = await checkFolder(folder, { host: opt.host });
  print(report);
  if (opt.write) {
    const saved = await writeFixes(report);
    const lines = saved.length ? saved.map(({ file, result }) => ui(lang, result, file)) : [ui(lang, 'nothingToWrite')];
    process.stdout.write(`\n${lines.join('\n')}\n`);
  }
  if (!opt.play || report.findings.some((f) => f.id === 'no-index')) return;
  const start = (at) => serveFolder(folder, {
    port: at,
    unpack: true,
    isolate: report.threads,
    onMissing: (p) => { if (p !== '/favicon.ico') process.stdout.write(`404  ${clean(p)}\n`); },
  });
  const server = await start(port).catch((error) => {
    // Another program has the usual port. Any free one will do.
    if (error.code === 'EADDRINUSE' && !opt.port) return start(0);
    throw error;
  });
  process.stdout.write(`\n${ui(lang, 'play', `http://localhost:${server.address().port}/`)}\n`);
}

function print(report) {
  process.stdout.write(opt.json ? `${JSON.stringify(report, null, 2)}\n` : toText(report, lang, { color }));
  process.exitCode = report.ok ? 0 : 1;
}
