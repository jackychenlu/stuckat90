// The paste-a-URL page. It listens on this computer only.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { check } from './check.mjs';
import { HOSTS } from './hosts.mjs';
import { describe } from './report.mjs';
import { LANGS, ui } from './text.mjs';

const MAX_RUNNING = 3;
const PAGE = new URL('./page.html', import.meta.url);

async function readBody(req, limit = 8192) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function serve({ port = 9090, allowPrivate = false } = {}) {
  const page = await readFile(PAGE, 'utf8');
  let running = 0;

  const server = http.createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, {
        'content-type': type,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      });
      res.end(body);
    };
    const json = (status, value) => send(status, 'application/json', JSON.stringify(value));

    // Any website can aim requests at localhost. Answer only to our own page:
    // the Host test stops DNS tricks, the Origin test stops other sites.
    const own = [`localhost:${server.address().port}`, `127.0.0.1:${server.address().port}`];
    if (!own.includes(req.headers.host)) return json(403, { error: 'Wrong host' });

    if (req.method === 'GET' && req.url === '/') return send(200, 'text/html; charset=utf-8', page);
    if (req.url !== '/check') return json(404, { error: 'Not found' });
    if (req.method !== 'POST') return json(405, { error: 'Use POST' });
    if (req.headers.origin !== `http://${req.headers.host}`) return json(403, { error: 'Wrong origin' });
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return json(415, { error: 'Send JSON' });
    if (running >= MAX_RUNNING) return json(429, { error: 'Busy' });

    running++;
    let lang = 'en';
    try {
      const input = JSON.parse(await readBody(req));
      if (LANGS.includes(input?.lang)) lang = input.lang;
      const host = Object.hasOwn(HOSTS, input?.host ?? '') ? input.host : undefined;
      const report = await check(input?.url, { host, trustTypedHost: allowPrivate });
      json(200, describe(report, lang));
    } catch (error) {
      if (error.code === 'BAD_URL') json(400, { error: ui(lang, 'badUrl') });
      else json(error.status ?? (error instanceof SyntaxError ? 400 : 500), { error: error.status || error instanceof SyntaxError ? 'Bad request' : 'Check failed' });
    } finally {
      running--;
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}
