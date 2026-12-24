import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../src/check.mjs';
import { asFolder, checkFolder, FOLDER_FINDINGS, LIMITS, serveFolder, writeFixes } from '../src/folder.mjs';
import { HOSTS } from '../src/hosts.mjs';
import { toText } from '../src/report.mjs';
import { godotBuild, pack, unityBuild, wasm } from './fixtures.mjs';

const BIN = fileURLToPath(new URL('../bin/stuckat90.mjs', import.meta.url));
const made = [];
const seen = new Set();
after(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))));

async function folder(files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'stuckat90-'));
  made.push(dir);
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), body);
  }
  return dir;
}
async function run(files, host) {
  const report = await checkFolder(typeof files === 'string' ? files : await folder(files), { host });
  for (const f of report.findings) seen.add(f.id);
  for (const lang of ['en', 'zh-TW']) assert.doesNotMatch(toText(report, lang), /undefined|\[object|NaN|localhost/);
  return report;
}
const ids = (report, level) => report.findings.filter((f) => !level || f.level === level).map((f) => f.id);
const page = (body) => Buffer.from(`<!doctype html><body>${body}</body>`);

test('an uncompressed export has nothing to fix on any host', async () => {
  for (const host of [undefined, ...Object.keys(HOSTS)]) {
    for (const files of [unityBuild({ ext: '' }), godotBuild()]) {
      const report = await run(files, host);
      const old = host === 'nginx' || host === 'apache'; // these may not know .wasm
      assert.deepEqual(ids(report), old ? ['host-wasm-type'] : [], host);
      assert.equal(report.fixes.length, old ? 1 : 0);
      assert.match(toText(report, 'en'), /ready to upload/);
      assert.equal(report.ok, true);
      assert.ok(report.files.length >= 3);
    }
  }
});

test('a packed export is fine, and the host gets its settings', async () => {
  for (const ext of ['br', 'gz']) {
    const report = await run(unityBuild({ ext }), 'nginx');
    assert.equal(report.ok, true);
    assert.deepEqual(ids(report), ['host-encoding']);
    assert.equal(report.findings[0].level, 'setup');
    assert.deepEqual(report.findings[0].files, [`Build/game.data.${ext}`, `Build/game.framework.js.${ext}`, `Build/game.wasm.${ext}`]);
    assert.match(report.fixes[0].code, new RegExp(`Content-Encoding ${ext === 'br' ? 'br' : 'gzip'}`));
    assert.match(toText(report, 'en'), /The files are fine\. Your host needs/);
  }
});

test('without a host it lists the headers and says how to get a config', async () => {
  const report = await run(unityBuild({ ext: 'br', threads: true }));
  assert.deepEqual(ids(report).sort(), ['host-encoding', 'host-isolation']);
  assert.match(report.fixes[0].code, /Cross-Origin-Opener-Policy/);
  assert.match(toText(report, 'en'), /Add --host/);
});

test('hosts that cannot send Content-Encoding need another build', async () => {
  for (const host of ['github-pages', 'netlify', 'cloudflare-pages', 'firebase']) {
    const report = await run(unityBuild({ ext: 'br' }), host);
    assert.equal(report.ok, false, host);
    assert.deepEqual(ids(report), ['host-no-encoding']);
    assert.deepEqual(report.fixes.map((f) => f.step), ['unity-fallback']);
    assert.equal((await run(unityBuild({ ext: 'unityweb' }), host)).ok, true, 'Decompression Fallback works there');
  }
});

test('itch.io labels packed files by itself', async () => {
  for (const ext of ['br', 'gz']) assert.deepEqual(ids(await run(unityBuild({ ext }), 'itch')), []);
});

test('threads: a box to tick on itch.io, a dead end on GitHub Pages', async () => {
  const itch = await run(godotBuild({ threads: true }), 'itch');
  assert.equal(itch.ok, true);
  assert.equal(itch.threads, true);
  assert.deepEqual(itch.fixes.map((f) => f.step), ['itch-isolation']);
  const github = await run(godotBuild({ threads: true }), 'github-pages');
  assert.deepEqual(ids(github, 'blocker'), ['host-no-isolation']);
  assert.deepEqual(github.fixes.map((f) => f.step), ['no-threads-godot']);
  const worker = await run(godotBuild({ threads: true, pwa: true }), 'github-pages');
  assert.deepEqual(ids(worker), ['isolation-worker']);
  assert.equal(worker.ok, true);
});

test('broken exports are caught before the upload', async () => {
  const missing = unityBuild({ ext: '' });
  delete missing['Build/game.data'];
  assert.deepEqual(ids(await run(missing), 'blocker'), ['missing']);
  assert.deepEqual(ids(await run({ ...godotBuild(), 'index.wasm': Buffer.from('version https://git-lfs.github.com/spec/v1\n') }), 'blocker'), ['lfs-pointer']);
  assert.deepEqual(ids(await run({ ...godotBuild(), 'index.pck': Buffer.alloc(0) }), 'blocker'), ['empty']);
  assert.ok(ids(await run({ ...godotBuild(), 'index.pck': Buffer.from('GDPC short') })).includes('size-mismatch'));
});

test('a name that differs only in case is named', async () => {
  const files = unityBuild({ ext: '' });
  files['Build/Game.wasm'] = files['Build/game.wasm'];
  delete files['Build/game.wasm'];
  const report = await run(files);
  assert.deepEqual(ids(report, 'blocker'), ['missing']);
  assert.equal(report.findings[0].data.actual, 'Build/Game.wasm');
  assert.match(toText(report, 'en'), /upper and lower case/);
});

test('files at the top of the site: blocked on itch.io, a warning elsewhere', async () => {
  const files = { 'index.html': page('<script type="module" src="/assets/game.js"></script>'), 'assets/game.js': Buffer.from('fetch("/assets/a.wasm")\n'), 'assets/a.wasm': wasm() };
  const itch = await run(files, 'itch');
  assert.deepEqual(ids(itch, 'blocker'), ['absolute-path']);
  assert.ok(itch.files.some((f) => f.url === 'assets/a.wasm'), 'still follows the script');
  assert.deepEqual(ids(await run(files, 'caddy')), ['absolute-path']);
  assert.equal((await run(files, 'nginx')).ok, true);
});

test('GitHub Pages hides folders that start with an underscore', async () => {
  const files = { 'index.html': page('<script src="_app/game.js"></script>'), '_app/game.js': Buffer.from('1\n') };
  const report = await run(files, 'github-pages');
  assert.deepEqual(ids(report, 'blocker'), ['missing']);
  assert.match(toText(report, 'en'), /\.nojekyll/);
  assert.equal((await run({ ...files, '.nojekyll': '' }, 'github-pages')).ok, true);
  assert.equal((await run(files, 'nginx')).ok, true);
});

test('size limits', async () => {
  const dir = await folder(godotBuild());
  await writeFile(path.join(dir, 'big.bin'), '');
  await truncate(path.join(dir, 'big.bin'), LIMITS['cloudflare-pages'].file + 1); // sparse, takes no space
  const cloudflare = await run(dir, 'cloudflare-pages');
  assert.deepEqual(ids(cloudflare, 'blocker'), ['host-limit']);
  assert.deepEqual(cloudflare.findings[0].files, ['big.bin']);
  assert.equal((await run(dir, 'itch')).ok, true);
  await truncate(path.join(dir, 'big.bin'), LIMITS.itch.total + 1);
  assert.deepEqual((await run(dir, 'itch')).findings.map((f) => f.data.what), ['file', 'total']);

  const many = { ...godotBuild(), [`${'d'.repeat(120)}/${'f'.repeat(120)}`]: '' };
  for (let i = 0; i < 1000; i++) many[`s/${i}`] = '';
  assert.deepEqual((await run(many, 'itch')).findings.map((f) => f.data.what), ['count', 'path']);
});

test('the wrong folder', async () => {
  const report = await run({ 'web/index.html': page(''), 'notes.txt': 'x' });
  assert.deepEqual(ids(report), ['no-index']);
  assert.match(toText(report, 'en'), /web\/index\.html/);
  assert.deepEqual(ids(await run({ 'a.txt': 'x' })), ['no-index']);
});

test('files on other servers are counted, not fetched', async () => {
  let hits = 0;
  const other = http.createServer((_, res) => { hits++; res.end(); });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  try {
    const url = `http://localhost:${other.address().port}`;
    const report = await run({ ...godotBuild(), 'index.html': page(`<script src="${url}/lib.js"></script><iframe src="${url}/"></iframe>`) });
    assert.ok(ids(report).includes('external-files'));
    // The whole game is somewhere else: nothing here was checked, so it must not look ready.
    const framed = await run({ 'index.html': page(`<iframe src="a.html"></iframe><iframe src="b.html"></iframe><iframe src="${url}/game/"></iframe>`), 'a.html': page(''), 'b.html': page('') });
    assert.ok(ids(framed).includes('external-files'));
    assert.equal(hits, 0);
  } finally {
    other.close();
  }
});

test('--play sends headers that pass the online check', async () => {
  for (const files of [unityBuild({ ext: 'br', threads: true }), unityBuild({ ext: 'gz' }), godotBuild({ threads: true })]) {
    const dir = await folder(files);
    const { threads } = await checkFolder(dir);
    const server = await serveFolder(dir, { unpack: true, isolate: threads });
    try {
      const url = `http://localhost:${server.address().port}/`;
      assert.deepEqual((await check(url, { trustTypedHost: true })).findings, []);
      const code = Object.keys(files).find((n) => /\.wasm/.test(n));
      await WebAssembly.compileStreaming(await fetch(url + code)); // a second opinion
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }
});

const raw = (port, options) => new Promise((resolve, reject) => {
  http.request({ port, host: '127.0.0.1', ...options }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
  }).on('error', reject).end();
});

test('the folder server stays inside the folder and on this computer', async () => {
  const outside = await folder({ 'secret.txt': 'secret' });
  const dir = await folder({ 'index.html': page(''), 'song.ogg': '0123456789', 'a b.txt': 'space' });
  await symlink(path.join(outside, 'secret.txt'), path.join(dir, 'link.txt'));
  const missing = [];
  const server = await serveFolder(dir, { onMissing: (p) => missing.push(p) });
  const { port } = server.address();
  const headers = { host: `localhost:${port}` };
  try {
    const up = path.basename(outside);
    for (const p of [`/../${up}/secret.txt`, `/%2e%2e/${up}/secret.txt`, `/..%2f${up}%2fsecret.txt`, `/..\\${up}\\secret.txt`, '/link.txt', '/%', '/nope']) {
      const res = await raw(port, { path: p, headers });
      assert.equal(res.status, 404, p);
      assert.doesNotMatch(res.body, /secret/);
    }
    assert.ok(missing.includes('/nope'));
    assert.equal((await raw(port, { path: '/', headers: { host: 'evil.example' } })).status, 403);
    assert.equal((await raw(port, { path: '/', method: 'POST', headers })).status, 405);
    assert.equal((await raw(port, { path: '/a%20b.txt?v=1', headers })).body, 'space');
    assert.equal(server.address().address, '127.0.0.1');
    const part = await raw(port, { path: '/song.ogg', headers: { ...headers, range: 'bytes=2-4' } });
    assert.deepEqual([part.status, part.body, part.headers['content-range']], [206, '234', 'bytes 2-4/10']);
    assert.equal((await raw(port, { path: '/song.ogg', headers: { ...headers, range: 'bytes=-3' } })).body, '789');
    assert.equal((await raw(port, { path: '/song.ogg', headers: { ...headers, range: 'bytes=50-' } })).status, 416);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('--write saves settings once and never replaces a file', async () => {
  const dir = await folder(unityBuild({ ext: 'br' }));
  const report = await run(dir, 'apache');
  assert.deepEqual(await writeFixes(report), [{ file: '.htaccess', result: 'written' }]);
  assert.equal(await readFile(path.join(dir, '.htaccess'), 'utf8'), `${report.fixes[0].code}\n`);
  assert.deepEqual(await writeFixes(await run(dir, 'apache')), [{ file: '.htaccess', result: 'same' }]);
  await writeFile(path.join(dir, '.htaccess'), 'Options -Indexes\n');
  assert.deepEqual(await writeFixes(await run(dir, 'apache')), [{ file: '.htaccess', result: 'exists' }]);
  assert.equal(await readFile(path.join(dir, '.htaccess'), 'utf8'), 'Options -Indexes\n');
  assert.deepEqual(await writeFixes(await run(dir, 'nginx')), [], 'nginx.conf does not live in the folder');
  const headers = await folder(godotBuild({ threads: true }));
  assert.deepEqual(await writeFixes(await run(headers, 'netlify')), [{ file: '_headers', result: 'written' }]);
});

test('what counts as a folder', async () => {
  const dir = await folder({ 'index.html': page('') });
  assert.equal(await asFolder(dir), dir);
  assert.equal(await asFolder(path.join(dir, 'index.html')), dir);
  assert.equal(await asFolder('https://example.com/game/'), null);
  assert.equal(await asFolder('example.com/game'), null);
  assert.equal(await asFolder('localhost:8000'), null);
  await assert.rejects(asFolder('./no-such-folder'), { code: 'NO_FOLDER' });
});

test('command line', async () => {
  const cli = (...args) => spawnSync(process.execPath, [BIN, '--lang', 'en', ...args], { encoding: 'utf8' });
  const dir = await folder(unityBuild({ ext: 'br', threads: true }));
  const ok = cli(dir, '--host', 'apache', '--write');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Saved \.htaccess/);
  assert.equal(cli(dir, '--host', 'github-pages').status, 1);
  assert.equal(JSON.parse(cli(dir, '--json').stdout).folder, dir);
  assert.equal(cli(dir, '--write').status, 2);
  assert.equal(cli('https://example.com', '--play').status, 2);
  assert.match(cli('./no-such-folder').stderr, /no such folder/i);

  const play = spawn(process.execPath, [BIN, '--lang', 'en', dir, '--play', '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    let out = '';
    const url = await new Promise((resolve, reject) => {
      play.stdout.on('data', (d) => { out += d; const m = out.match(/Play it here: (\S+)[\s\S]*stop\./); if (m) resolve(m[1]); });
      play.on('exit', () => reject(new Error(out)));
    });
    assert.deepEqual((await check(url, { trustTypedHost: true })).findings, []);
  } finally {
    play.kill();
  }
});

test('gzip packed by hand outside Unity', async () => {
  const report = await run({ 'index.html': page('<script src="game.js.gz"></script>'), 'game.js.gz': pack.gz(Buffer.from('console.log("a game")\n')) }, 'firebase');
  assert.deepEqual(report.fixes.map((f) => f.step), ['upload-uncompressed']);
});

test('every folder finding is covered', () => {
  assert.deepEqual(FOLDER_FINDINGS.filter((id) => !seen.has(id)), []);
});
