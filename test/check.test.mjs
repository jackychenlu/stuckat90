import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/check.mjs';
import { FOLDER_FINDINGS } from '../src/folder.mjs';
import { toText } from '../src/report.mjs';
import { findingIds, findingText } from '../src/text.mjs';
import { godotBuild, host, pack, unityBuild, wasm } from './fixtures.mjs';

const seen = new Set();

async function run(files, spoil, options = {}, path = '') {
  const site = await host(files, spoil);
  try {
    const report = await check(site.url + path, { trustTypedHost: true, ...options });
    for (const f of report.findings) seen.add(f.id);
    // Every report has to be printable in both languages.
    for (const lang of ['en', 'zh-TW']) assert.doesNotMatch(toText(report, lang), /undefined|\[object|NaN/);
    return Object.assign(report, { requests: site.requests, site });
  } finally {
    await site.close();
  }
}
const ids = (report, level) => report.findings.filter((f) => !level || f.level === level).map((f) => f.id);
const ISOLATED = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' };
const isolate = (file, a) => { if (file.endsWith('.html')) Object.assign(a.headers, ISOLATED); };

for (const ext of ['br', 'gz', '']) {
  test(`a correct Unity build passes (${ext || 'uncompressed'})`, async () => {
    const report = await run(unityBuild({ ext }));
    assert.deepEqual(report.findings, []);
    assert.equal(report.engine, 'unity');
    assert.equal(report.files.length, 4);
    assert.equal(report.ok, true);
  });
}

for (const ext of ['br', 'gz']) {
  test(`Unity .${ext} without Content-Encoding`, async () => {
    const report = await run(unityBuild({ ext }), (f, a) => { delete a.headers['content-encoding']; });
    assert.deepEqual(ids(report, 'blocker'), ['encoding-missing']);
    assert.equal(report.findings[0].files.length, 3);
    assert.equal(report.findings[0].data.encoding, ext === 'br' ? 'br' : 'gzip');
  });
}

test('Content-Encoding on files that are not compressed', async () => {
  const report = await run(unityBuild({ ext: '' }), (f, a) => { if (f.endsWith('.wasm')) a.headers['content-encoding'] = 'gzip'; });
  assert.deepEqual(ids(report, 'blocker'), ['encoding-wrong']);
});

test('gzip files labelled as Brotli', async () => {
  const report = await run(unityBuild({ ext: 'gz' }), (f, a) => { if (f.endsWith('.gz')) a.headers['content-encoding'] = 'br'; });
  assert.deepEqual(ids(report, 'blocker'), ['encoding-wrong']);
  assert.equal(report.findings[0].data.actual, 'gzip');
});

test('files compressed a second time by the server', async () => {
  const report = await run(unityBuild({ ext: 'br' }), (f, a) => {
    if (f.endsWith('.br')) { a.body = pack.gz(a.body); a.headers['content-encoding'] = 'gzip'; }
  });
  assert.deepEqual(ids(report, 'blocker'), ['encoding-double']);
});

test('two encodings that are both declared are fine', async () => {
  const report = await run(unityBuild({ ext: 'br' }), (f, a) => {
    if (f.endsWith('.br')) { a.body = pack.gz(a.body); a.headers['content-encoding'] = 'br, gzip'; }
  });
  assert.deepEqual(ids(report), []);
});

test('Decompression Fallback works without headers, and is only a remark', async () => {
  const report = await run(unityBuild({ ext: 'unityweb' }));
  assert.equal(report.ok, true);
  assert.deepEqual(ids(report), ['unityweb-slow']);
});

test('wrong type for .wasm is a warning, also with a charset', async () => {
  for (const type of ['application/octet-stream', 'application/wasm; charset=utf-8']) {
    const report = await run(unityBuild(), (f, a) => { if (f.includes('.wasm')) a.headers['content-type'] = type; });
    assert.equal(report.ok, true);
    assert.deepEqual(ids(report), ['wasm-type']);
  }
});

test('missing file, and a catch-all page in its place', async () => {
  const gone = unityBuild();
  delete gone['Build/game.wasm.br'];
  assert.deepEqual(ids(await run(gone), 'blocker'), ['missing']);
  const spa = await run(gone, (f, a) => { if (a.status === 404) { a.status = 200; } });
  assert.deepEqual(ids(spa, 'blocker'), ['html-instead']);
});

test('403, empty file, Git LFS pointer', async () => {
  const spoil = (change) => (f, a) => { if (f === 'index.pck') change(a); };
  assert.deepEqual(ids(await run(godotBuild(), spoil((a) => { a.status = 403; })), 'blocker'), ['http-error']);
  assert.deepEqual(ids(await run(godotBuild(), spoil((a) => { a.body = Buffer.alloc(0); })), 'blocker'), ['empty']);
  const pointer = Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n');
  assert.deepEqual(ids(await run(godotBuild(), spoil((a) => { a.body = pointer; })), 'blocker'), ['lfs-pointer']);
});

test('Godot without threads needs no isolation headers', async () => {
  const report = await run(godotBuild());
  assert.equal(report.engine, 'godot');
  assert.equal(report.threads, false);
  assert.deepEqual(report.findings, []);
});

test('threads without isolation headers', async () => {
  for (const build of [godotBuild({ threads: true }), unityBuild({ threads: true })]) {
    const report = await run(build);
    assert.equal(report.threads, true);
    assert.deepEqual(ids(report, 'blocker'), ['isolation-missing']);
    assert.equal(report.findings[0].data.missing.length, 2);
    assert.equal((await run(build, isolate)).ok, true);
  }
});

test('threads are read from the .wasm when the page does not say', async () => {
  const files = godotBuild({ threads: true });
  files['index.html'] = Buffer.from(files['index.html'].toString().replace(/const GODOT_THREADS_ENABLED.*\n/, ''));
  assert.deepEqual(ids(await run(files), 'blocker'), ['isolation-missing']);
});

test('a header value that looks right but is not', async () => {
  const report = await run(godotBuild({ threads: true }), (f, a) => {
    if (f === 'index.html') Object.assign(a.headers, ISOLATED, { 'cross-origin-opener-policy': 'same-origin-allow-popups' });
  });
  assert.deepEqual(report.findings[0].data.missing, ['Cross-Origin-Opener-Policy: same-origin']);
});

test('a service worker workaround is a warning', async () => {
  const report = await run(godotBuild({ threads: true, pwa: true }));
  assert.equal(report.ok, true);
  assert.deepEqual(ids(report), ['isolation-worker']);
});

test('an export that was only half uploaded', async () => {
  const report = await run(godotBuild(), (f, a) => { if (f === 'index.pck') a.body = a.body.subarray(0, 900); });
  assert.deepEqual(ids(report), ['size-mismatch']);
});

const phaser = (extra = {}) => ({
  'play/index.html': Buffer.from('<!doctype html><script type="module" crossorigin src="/assets/main.js"></script>'),
  'assets/main.js': Buffer.from('console.log("game")'),
  ...extra,
});

test('scripts: wrong type stops modules, and nosniff stops the rest', async () => {
  const wrong = (f, a) => { if (f.endsWith('.js')) a.headers['content-type'] = 'text/plain'; };
  assert.deepEqual(ids(await run(phaser(), wrong, {}, 'play/'), 'blocker'), ['script-type']);
  assert.deepEqual(ids(await run(godotBuild(), wrong)), []);
  const strict = await run(godotBuild(), (f, a) => { wrong(f, a); a.headers['x-content-type-options'] = 'nosniff'; });
  assert.deepEqual(ids(strict, 'blocker'), ['script-type']);
});

test('root paths in a subfolder get the right hint', async () => {
  const files = phaser();
  delete files['assets/main.js'];
  const report = await run(files, undefined, {}, 'play/');
  assert.equal(report.findings[0].data.rootPath, true);
  assert.match(findingText('en', report.findings[0]).action, /base/);
});

test('a .wasm that only a script mentions is found', async () => {
  const files = phaser({ 'assets/main.js': Buffer.from('fetch("physics.wasm")'), 'assets/physics.wasm': wasm() });
  const report = await run(files, (f, a) => { if (f.endsWith('.wasm')) a.headers['content-type'] = 'text/plain'; }, {}, 'play/');
  assert.deepEqual(ids(report), ['wasm-type']);
  delete files['assets/physics.wasm'];
  const gone = await run(files, undefined, {}, 'play/');
  assert.equal(gone.ok, true, 'a guess must not become a verdict');
  assert.deepEqual(ids(gone, 'warning'), ['missing']);
});

test('Content-Security-Policy without wasm-unsafe-eval', async () => {
  const csp = (value) => (f, a) => { if (f === 'index.html') a.headers['content-security-policy'] = value; };
  assert.deepEqual(ids(await run(godotBuild(), csp("script-src 'self' 'unsafe-inline'")), 'blocker'), ['csp-wasm']);
  assert.deepEqual(ids(await run(godotBuild(), csp("script-src 'self' 'wasm-unsafe-eval'"))), []);
  assert.deepEqual(ids(await run(godotBuild(), csp("img-src 'self'"))), []);
});

test('files on another server', async () => {
  const build = unityBuild();
  const cdn = await host(build, (f, a) => { if (cdn.allow) a.headers['access-control-allow-origin'] = cdn.allow; });
  try {
    const html = build['index.html'].toString().replace('buildUrl = "Build"', `buildUrl = "${cdn.url}Build"`);
    const page = { 'index.html': Buffer.from(html) };
    const closed = await run(page);
    assert.deepEqual(ids(closed, 'blocker'), ['cors-missing']);
    assert.equal(closed.findings[0].files.length, 2, 'data and wasm use fetch, the scripts do not');
    cdn.allow = '*';
    assert.deepEqual(ids(await run(page)), []);
    assert.deepEqual(ids(await run(page, isolate), 'blocker'), ['corp-missing']);
  } finally {
    await cdn.close();
  }
});

test('a game in a frame: both pages count', async () => {
  const files = { ...godotBuild({ threads: true }) };
  files['game.html'] = files['index.html'];
  files['index.html'] = Buffer.from('<h1>Portal</h1><iframe src="game.html" allow="fullscreen"></iframe>');
  const inner = await run(files, (f, a) => { if (f === 'game.html') Object.assign(a.headers, ISOLATED); });
  assert.match(inner.gameUrl, /game\.html$/);
  assert.deepEqual(ids(inner, 'blocker'), ['isolation-missing']);
  assert.equal((await run(files, isolate)).ok, true);
  const refused = await run(files, (f, a) => { isolate(f, a); if (f === 'game.html') a.headers['x-frame-options'] = 'DENY'; });
  assert.deepEqual(ids(refused, 'blocker'), ['frame-refused']);
});

test('a frame on another origin must be given isolation', async () => {
  const game = await host(godotBuild({ threads: true }), isolate);
  try {
    const portal = (allow) => ({ 'index.html': Buffer.from(`<iframe src="${game.url}" allow="${allow}"></iframe>`) });
    assert.deepEqual(ids(await run(portal('fullscreen'), isolate), 'blocker'), ['frame-not-isolated']);
    assert.deepEqual(ids(await run(portal('fullscreen; cross-origin-isolated'), isolate)), []);
  } finally {
    await game.close();
  }
});

test('old Unity builds with a Build/*.json list', async () => {
  const files = {
    'index.html': Buffer.from('<script src="Build/UnityLoader.js"></script><script>UnityLoader.instantiate("unityContainer", "Build/old.json", {});</script>'),
    'Build/UnityLoader.js': Buffer.from('var UnityLoader = {};'),
    'Build/old.json': Buffer.from(JSON.stringify({ dataUrl: 'old.data.unityweb', wasmCodeUrl: 'old.wasm.code.unityweb', wasmFrameworkUrl: 'old.wasm.framework.unityweb' })),
    'Build/old.data.unityweb': pack.gz(Buffer.from('UnityWebData1.0\0rest')),
    'Build/old.wasm.code.unityweb': pack.gz(wasm()),
  };
  const report = await run(files);
  assert.deepEqual(ids(report, 'blocker'), ['missing']);
  assert.equal(report.files.length, 5);
});

test('problems with the page itself', async () => {
  const page = (change) => run({ 'index.html': Buffer.from('<p>hi') }, (f, a) => change(a));
  assert.deepEqual(ids(await page((a) => { a.status = 500; })), ['page-status']);
  assert.deepEqual(ids(await page((a) => { a.headers['content-type'] = 'text/plain'; })), ['page-type']);
  assert.deepEqual(ids(await page((a) => { a.headers['content-encoding'] = 'br'; })), ['page-encoding']);
  assert.deepEqual(ids(await page(() => {})), ['nothing-found']);
  const gone = await host({});
  await gone.close();
  const report = await check(gone.url, { trustTypedHost: true });
  assert.deepEqual(ids(report), ['page-unreachable']);
  seen.add('page-unreachable');
});

test('large uncompressed code', async () => {
  const files = godotBuild();
  files['index.wasm'] = wasm({ padding: 1_500_000 });
  files['index.html'] = Buffer.from(files['index.html'].toString().replace(/"index.wasm":\d+/, `"index.wasm":${files['index.wasm'].length}`));
  const report = await run(files);
  assert.deepEqual(ids(report), ['not-compressed']);
});

test('reads the start of big files, not all of them', async () => {
  const files = unityBuild({ ext: '' });
  files['Build/game.data'] = Buffer.concat([files['Build/game.data'], Buffer.alloc(30_000_000)]);
  const report = await run(files);
  assert.equal(report.ok, true);
  assert.equal(report.requests.filter((r) => r.url === '/Build/game.data').length, 1);
});

test('sends no cookies, credentials or referrer', async () => {
  const site = await host(unityBuild());
  await check(site.url.replace('http://', 'http://user:secret@'), { trustTypedHost: true });
  await site.close();
  assert.equal(site.requests.length, 5, 'one request for each file');
  for (const { headers } of site.requests) {
    for (const h of ['cookie', 'authorization', 'referer']) assert.equal(headers[h], undefined);
  }
});

test('a hostile page cannot write escape codes to the terminal', async () => {
  const files = { 'index.html': Buffer.from('<script src="a.js"></script>'), 'a.js': Buffer.from('1') };
  const report = await run(files, (f, a) => { if (f === 'a.js') { a.headers['content-type'] = 'image/png\u009b31m'; } });
  assert.doesNotMatch(toText(report, 'en'), /[\u001b\u009b]/);
});

// Needs a non-local http or https address, which this machine cannot serve.
const RULES_TESTED_IN_UNIT = ['mixed-content', 'private-address', 'page-private', 'file-unreachable', 'brotli-over-http', 'threads-insecure', 'godot-insecure'];
test('every finding is covered by a test', () => {
  const missing = findingIds.filter((id) => !seen.has(id) && !RULES_TESTED_IN_UNIT.includes(id) && !FOLDER_FINDINGS.includes(id));
  assert.deepEqual(missing, []);
});
