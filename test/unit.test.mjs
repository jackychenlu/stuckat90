import { test } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { createGuard, isPublicAddress } from '../src/guard.mjs';
import { check, parseTarget } from '../src/check.mjs';
import { decodeBody, sniff, wasmUsesThreads } from '../src/decode.mjs';
import { detectHost } from '../src/hosts.mjs';
import { acceptEncodingFor } from '../src/net.mjs';
import { readPage } from '../src/discover.mjs';
import { checkFile, checkPage } from '../src/rules.mjs';
import { findingText } from '../src/text.mjs';
import { pack, wasm } from './fixtures.mjs';

test('private and special addresses are recognised', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['1.1.1.1', '172.32.0.1', '192.167.1.1', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('odd spellings of loopback do not get past the guard', async () => {
  for (const url of ['http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://localhost/', 'http://LOCALHOST./', 'http://a.localhost/', 'http://169.254.169.254/latest/meta-data/']) {
    const report = await check(url);
    assert.equal(report.ok, false);
    assert.ok(['page-private', 'page-unreachable'].includes(report.findings[0].id), url);
    if (!url.includes('LOCALHOST.')) assert.equal(report.findings[0].id, 'page-private', url);
  }
});

test('a public name that resolves to a private address is refused at connect time', (t, done) => {
  t.mock.method(dns, 'lookup', (host, options, callback) => callback(null, [{ address: '93.184.215.14', family: 4 }, { address: '10.0.0.5', family: 4 }]));
  createGuard().lookup('rebind.example', { all: true }, (error) => {
    assert.equal(error.code, 'BLOCKED_ADDRESS');
    createGuard(['rebind.example']).lookup('rebind.example', { all: true }, (e, list) => {
      assert.equal(e, null);
      assert.equal(list.length, 2);
      done();
    });
  });
});

test('trusting the typed host does not trust the hosts it points to', () => {
  const guard = createGuard(['localhost']);
  guard.checkUrl(new URL('http://localhost:8000/'));
  assert.throws(() => guard.checkUrl(new URL('http://192.168.0.1/')), { code: 'BLOCKED_ADDRESS' });
  assert.throws(() => guard.checkUrl(new URL('file:///etc/passwd')), { code: 'BAD_PROTOCOL' });
});

test('addresses as people type them', () => {
  assert.equal(parseTarget(' example.com/game ').href, 'https://example.com/game');
  assert.equal(parseTarget('localhost:8000').href, 'http://localhost:8000/');
  assert.equal(parseTarget('https://u:p@example.com/#x').href, 'https://example.com/');
  for (const bad of ['', '   ', 'ftp://example.com', 'http://', null]) assert.throws(() => parseTarget(bad), { code: 'BAD_URL' });
});

test('Brotli is only offered where browsers offer it', () => {
  assert.match(acceptEncodingFor(new URL('https://a.example')), /br/);
  assert.match(acceptEncodingFor(new URL('http://localhost:1')), /br/);
  assert.doesNotMatch(acceptEncodingFor(new URL('http://a.example')), /br/);
});

test('threads are read out of the module, and the stand-ins are real modules', async () => {
  for (const threads of [true, false]) {
    const bytes = wasm({ threads });
    assert.equal(WebAssembly.validate(bytes), true);
    assert.equal(wasmUsesThreads(bytes), threads);
    assert.equal(wasmUsesThreads(bytes.subarray(0, 12)), null);
  }
  assert.equal(wasmUsesThreads(Buffer.from('hello')), null);
});

test('files that were cut short still decode', async () => {
  const text = Buffer.from(Array.from({ length: 60000 }, (_, i) => `${Math.sin(i)}\n`).join(''));
  for (const [ext, encoding] of [['br', 'br'], ['gz', 'gzip']]) {
    const cut = pack[ext](text).subarray(0, 100_000);
    const result = await decodeBody(cut, encoding, 'js');
    assert.equal(result.ok, true);
    assert.ok(result.plain.length > 50_000);
    assert.equal(result.plain.compare(text.subarray(0, result.plain.length)), 0);
  }
});

test('noise is not mistaken for Brotli', async () => {
  let seed = 1;
  for (let i = 0; i < 300; i++) {
    const noise = Buffer.from(Array.from({ length: 400 }, () => (seed = (seed * 48271) % 2147483647) & 255));
    assert.equal((await decodeBody(noise, undefined, 'js')).leftover, null);
  }
  assert.equal(sniff(Buffer.from('\uFEFF  <!DOCTYPE html>')), 'html');
});

test('hosts are recognised', () => {
  const at = (url, headers = {}) => detectHost(new URL(url), headers);
  assert.equal(at('https://me.github.io/g/'), 'github-pages');
  assert.equal(at('https://html-classic.itch.zone/html/1/index.html', { server: 'cloudflare' }), 'itch');
  assert.equal(at('https://game.example', { server: 'Vercel' }), 'vercel');
  assert.equal(at('https://game.example', { server: 'nginx/1.24.0 (Ubuntu)' }), 'nginx');
  assert.equal(at('https://game.example', { server: 'LiteSpeed' }), 'apache');
  assert.equal(at('https://github.io.evil.example'), null);
});

test('the itch.io player is found behind its Run button', () => {
  const html = '<div data-iframe="&lt;iframe src=&quot;https://html-classic.itch.zone/html/1/index.html?v=1&amp;amp;x=2&quot; allow=&quot;autoplay; cross-origin-isolated&quot;&gt;&lt;/iframe&gt;"></div>';
  const [frame] = readPage(html, new URL('https://a.itch.io/g')).iframes;
  assert.equal(frame.url.href, 'https://html-classic.itch.zone/html/1/index.html?v=1&x=2');
  assert.match(frame.allow, /cross-origin-isolated/);
});

// These need public http and https addresses, so they feed the rules directly.
const page = (href, extra = {}) => ({ url: new URL(href), headers: {}, metaCsp: [], engine: 'unity', threads: null, isolationWorker: false, ...extra });
const file = (href, extra = {}) => {
  const url = new URL(href);
  return {
    asset: { url, ref: url.pathname, kind: 'wasm', load: 'fetch', certain: true },
    res: { url, status: 200, headers: { 'content-type': 'application/wasm' }, body: wasm(), complete: true },
    decoded: { declared: [], ok: true, leftover: null, kind: 'wasm' },
    ...extra,
  };
};
const only = (list, id) => {
  assert.deepEqual(list.map((f) => f.id), [id]);
  assert.equal(list[0].level, 'blocker');
  for (const lang of ['en', 'zh-TW']) assert.doesNotMatch(Object.values(findingText(lang, list[0])).join(), /undefined/);
};

test('rules that depend on http and https', () => {
  const insecure = page('http://game.example/');
  const br = file('http://game.example/a.wasm.br', { decoded: { declared: ['br'], ok: true, leftover: null, kind: 'wasm' } });
  only(checkFile(br, insecure), 'brotli-over-http');
  only(checkFile(file('http://game.example/a.wasm'), page('https://game.example/')), 'mixed-content');
  only(checkFile(file('http://10.0.0.1/a.wasm', { error: { code: 'BLOCKED_ADDRESS' } }), insecure), 'private-address');
  only(checkFile(file('https://game.example/a.wasm', { error: { code: 'ECONNRESET' } }), page('https://game.example/')), 'file-unreachable');
  only(checkPage(insecure, null, [{ ...file('http://game.example/a.wasm'), threads: true }]).findings, 'threads-insecure');
  only(checkPage(page('http://game.example/', { engine: 'godot', threads: false }), null, []).findings, 'godot-insecure');
});
