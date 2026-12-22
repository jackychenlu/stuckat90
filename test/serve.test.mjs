import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from '../src/serve.mjs';
import { HOSTS } from '../src/hosts.mjs';
import { host, unityBuild } from './fixtures.mjs';

let strict;
let open;
let game;
before(async () => {
  strict = await serve({ port: 0 });
  open = await serve({ port: 0, allowPrivate: true });
  game = await host(unityBuild(), (f, a) => { delete a.headers['content-encoding']; });
});
after(async () => { strict.close(); open.close(); await game.close(); });

function ask(server, { body = {}, method = 'POST', path = '/check', headers = {} } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method, path,
      headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, 'content-type': 'application/json', ...headers },
    }, async (res) => {
      let text = '';
      for await (const chunk of res) text += chunk;
      resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
    });
    req.on('error', reject);
    req.end(method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined);
  });
}

test('listens on this computer only', () => {
  assert.equal(strict.address().address, '127.0.0.1');
});

test('the page is served with a policy that forbids outside code', async () => {
  const res = await ask(strict, { method: 'GET', path: '/' });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-security-policy'], /default-src 'none'/);
  assert.doesNotMatch(res.text, /innerHTML|https?:\/\/(?!example\.com)/);
});

test('the host list on the page matches the hosts the tool knows', async () => {
  const html = await readFile(new URL('../src/page.html', import.meta.url), 'utf8');
  assert.deepEqual([...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]), Object.keys(HOSTS));
});

test('checks a game and answers in the chosen language', async () => {
  const res = await ask(open, { body: { url: game.url, lang: 'zh-TW', host: 'nginx' } });
  assert.equal(res.status, 200);
  const r = res.json();
  assert.equal(r.ok, false);
  assert.match(r.headline, /打不開/);
  assert.match(r.fixes[0].code, /Content-Encoding br/);
});

test('refuses private addresses unless told otherwise', async () => {
  const before = game.requests.length;
  const res = await ask(strict, { body: { url: game.url } });
  assert.equal(res.json().findings[0].id, 'page-private');
  assert.equal(game.requests.length, before, 'nothing was sent');
});

test('other websites cannot use it', async () => {
  const body = { url: game.url };
  assert.equal((await ask(open, { body, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await ask(open, { body, headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await ask(open, { body, headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await ask(open, { method: 'GET' })).status, 405);
});

test('bad input gets a clear answer', async () => {
  assert.equal((await ask(open, { body: { url: 'ftp://x' } })).status, 400);
  assert.equal((await ask(open, { body: '{' })).status, 400);
  assert.equal((await ask(open, { body: 'null' })).status, 400);
  assert.equal((await ask(open, { body: { url: 'x'.repeat(9000) } })).status, 413);
});

test('command line: exit codes and output', async () => {
  const bin = fileURLToPath(new URL('../bin/stuckat90.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' });
  assert.equal(run('--help').status, 0);
  assert.equal(run().status, 2);
  assert.equal(run('ftp://x').status, 2);
  assert.equal(run('http://a.example', '--host', 'toString').status, 2);
  // Port 9 is closed, so this ends quickly with "did not answer".
  const down = run('http://localhost:9', '--json');
  assert.equal(down.status, 1);
  assert.equal(JSON.parse(down.stdout).findings[0].id, 'page-unreachable');
});
