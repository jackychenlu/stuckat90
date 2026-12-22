#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { check } from '../src/check.mjs';
import { HOSTS } from '../src/hosts.mjs';
import { toText } from '../src/report.mjs';
import { LANGS, ui } from '../src/text.mjs';

const HELP = `stuckat90 - why won't my web game load?

  stuckat90 <url>            check a game that is already online
  stuckat90 --serve          open a local page with a box to paste the URL in

Options
  --host <name>   write the fix for this host: ${Object.keys(HOSTS).join(', ')}
  --lang <lang>   ${LANGS.join(' or ')} (default: your system language)
  --json          print the raw report
  --port <n>      port for --serve (default 9090)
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
      port: { type: 'string' }, 'allow-private': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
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

if (opt.serve) {
  const { serve } = await import('../src/serve.mjs');
  const port = Number(opt.port ?? 9090);
  if (!Number.isInteger(port) || port < 0 || port > 65535) usage('--port needs a number from 0 to 65535.');
  const server = await serve({ port, allowPrivate: opt['allow-private'] });
  process.stdout.write(`http://localhost:${server.address().port}\n`);
} else {
  if (positionals.length !== 1) usage('Give me one URL.');
  try {
    // The person at the keyboard typed this address, so a local one is fine.
    const report = await check(positionals[0], { host: opt.host, trustTypedHost: true });
    process.stdout.write(opt.json ? `${JSON.stringify(report, null, 2)}\n` : toText(report, lang, { color: process.stdout.isTTY && !process.env.NO_COLOR }));
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    if (error.code !== 'BAD_URL') throw error;
    usage(ui(lang, 'badUrl'));
  }
}
