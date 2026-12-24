// Checks an export that is still on this computer. The folder is served for a
// moment the way the chosen host would serve it, and the normal check runs
// against that. What the host has to be told is reported apart from what is
// broken in the export itself.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readdir, realpath, stat, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { check } from './check.mjs';

const MIB = 1024 * 1024;
const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm',
  json: 'application/json', css: 'text/css', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', woff: 'font/woff', woff2: 'font/woff2',
};
const OTHER = 'application/octet-stream';
const typeOf = (name) => TYPES[path.extname(name).slice(1).toLowerCase()] ?? OTHER;
const ISOLATION = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' };

// Hosts that send Content-Encoding for ready-made .br and .gz files by
// themselves. Source: itch.io/docs/creators/html5, read 2026-12-24.
const KNOWS_COMPRESSION = new Set(['itch']);
// Hosts where the setting does not exist, so the build has to change instead.
const NO_COMPRESSION = new Set(['netlify', 'cloudflare-pages', 'firebase', 'github-pages']);
const NO_ISOLATION = new Set(['github-pages']);
// The nginx 1.24 and Apache 2.4 packages of Ubuntu 24.04 have no type for .wasm.
const MAY_NOT_KNOW_WASM = new Set(['nginx', 'apache']);
/** Size rules from each host's own documentation, read 2026-12-24. */
export const LIMITS = {
  itch: { file: 200 * MIB, total: 500 * MIB, count: 1000, path: 240 },
  'cloudflare-pages': { file: 25 * MIB, count: 20000 },
  'github-pages': { file: 100 * MIB, total: 1024 * MIB },
};
/** Findings that only a folder check can give. */
export const FOLDER_FINDINGS = ['no-index', 'host-encoding', 'host-no-encoding', 'host-isolation', 'host-no-isolation', 'host-wasm-type', 'host-limit', 'absolute-path', 'external-files'];
/** Files a host reads from the published folder itself. */
const WRITABLE = new Set(['.htaccess', '_headers', 'vercel.json']);

/** The folder with index.html, or null when the text does not name one on disk. */
export async function asFolder(text) {
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(text)) return null;
  const info = await stat(text).catch(() => null);
  if (info?.isDirectory()) return path.resolve(text);
  if (info?.isFile() && /\.html?$/i.test(text)) return path.dirname(path.resolve(text));
  if (/^(\.|~|\/|[a-z]:[\\/])|\\/i.test(text)) throw Object.assign(new Error('No such folder'), { code: 'NO_FOLDER' });
  return null;
}

/**
 * The real file behind a URL path, or null. Names are compared letter by
 * letter: Windows and macOS would accept the wrong case, web hosts do not.
 */
async function locate(root, urlPath) {
  let parts;
  try {
    parts = decodeURIComponent(urlPath).split('/').filter(Boolean);
  } catch {
    return null;
  }
  if (parts.some((p) => p === '..' || p === '.' || /[\\\0]/.test(p))) return null;
  if (!parts.length || urlPath.endsWith('/')) parts.push('index.html');
  let at = root;
  for (const part of parts) {
    const names = await readdir(at).catch(() => []);
    if (!names.includes(part)) return null;
    at = path.join(at, part);
  }
  // A link inside the folder must not lead out of it.
  const real = await realpath(at).catch(() => null);
  if (!real || path.relative(root, real).startsWith('..') || path.isAbsolute(path.relative(root, real))) return null;
  const info = await stat(real);
  return info.isFile() ? { file: real, size: info.size } : null;
}

function headersFor(file, unpack) {
  const packed = /\.(br|gz)$/i.exec(file);
  if (!unpack || !packed) return { 'content-type': typeOf(file) };
  return { 'content-type': typeOf(file.slice(0, -3)), 'content-encoding': packed[1].toLowerCase() === 'br' ? 'br' : 'gzip' };
}

/**
 * Serve a folder on this computer only.
 *
 * @param {{ port?: number, unpack?: boolean, isolate?: boolean, hide?: (path: string) => boolean, onMissing?: (path: string) => void }} options
 *   unpack: send the right Content-Encoding for .br and .gz files
 *   isolate: send the headers that threads need
 */
export async function serveFolder(dir, { port = 0, unpack = false, isolate = false, hide = () => false, onMissing = () => {} } = {}) {
  const root = await realpath(dir);
  const server = http.createServer(async (req, res) => {
    const end = (status, headers = {}, body = '') => {
      res.writeHead(status, { 'content-type': 'text/html', 'cache-control': 'no-store', ...headers });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      // Another website can aim a name of its own at this computer.
      const own = [`localhost:${server.address().port}`, `127.0.0.1:${server.address().port}`];
      if (!own.includes(req.headers.host)) return end(403);
      if (req.method !== 'GET' && req.method !== 'HEAD') return end(405);
      const urlPath = req.url.split(/[?#]/)[0];
      const found = hide(urlPath) ? null : await locate(root, urlPath);
      if (!found) {
        onMissing(urlPath);
        return end(404, {}, '<!doctype html><title>404</title>Not found');
      }
      const headers = { 'cache-control': 'no-store', 'accept-ranges': 'bytes', ...headersFor(found.file, unpack), ...(isolate ? ISOLATION : {}) };
      let start = 0;
      let last = found.size - 1;
      let status = 200;
      // Safari plays sound and video only from servers that can send a part.
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (range && (range[1] || range[2]) && !headers['content-encoding']) {
        if (range[1]) {
          start = Number(range[1]);
          if (range[2]) last = Math.min(last, Number(range[2]));
        } else start = Math.max(0, found.size - Number(range[2]));
        if (start > last) return end(416, { 'content-range': `bytes */${found.size}` });
        status = 206;
        headers['content-range'] = `bytes ${start}-${last}/${found.size}`;
      }
      res.writeHead(status, { ...headers, 'content-length': last - start + 1 });
      if (req.method === 'HEAD' || !found.size) return res.end();
      const stream = createReadStream(found.file, { start, end: last });
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch {
      if (res.headersSent) res.destroy();
      else end(500);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}

const stop = (server) => new Promise((resolve) => {
  server.closeAllConnections();
  server.close(resolve);
});

async function listFiles(root) {
  const out = [];
  const walk = async (dir, prefix) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.DS_Store') continue;
      const name = prefix + entry.name;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), `${name}/`);
      else {
        const info = await stat(path.join(dir, entry.name)).catch(() => null);
        if (info?.isFile()) out.push({ name, size: info.size });
      }
    }
  };
  await walk(root, '');
  return out;
}

function limitFindings(files, host) {
  const limit = LIMITS[host];
  if (!limit) return [];
  const out = [];
  const add = (what, value, max, names = []) => out.push({ id: 'host-limit', level: 'blocker', files: names, data: { host, what, value, max } });
  const big = files.filter((f) => f.size > limit.file);
  if (big.length) add('file', Math.max(...big.map((f) => f.size)), limit.file, big.map((f) => f.name));
  const total = files.reduce((sum, f) => sum + f.size, 0);
  if (limit.total && total > limit.total) add('total', total, limit.total);
  if (limit.count && files.length > limit.count) add('count', files.length, limit.count);
  const long = limit.path ? files.filter((f) => f.name.length > limit.path) : [];
  if (long.length) add('path', Math.max(...long.map((f) => f.name.length)), limit.path, long.map((f) => f.name));
  return out;
}

/** Turn "the server did X" into "your host has to do X", or "it cannot". */
function forHost(host, names) {
  return (findings, page, files) => {
    const out = [];
    const packed = new Set(findings.filter((f) => f.id === 'encoding-missing').map((f) => f.file));
    for (const f of findings) {
      if (f.id === 'encoding-missing') {
        const can = !NO_COMPRESSION.has(host);
        out.push({ ...f, id: can ? 'host-encoding' : 'host-no-encoding', level: can ? 'setup' : 'blocker', data: { ...f.data, host } });
      } else if (f.id === 'isolation-missing') {
        const can = !NO_ISOLATION.has(host);
        out.push({ ...f, id: can ? 'host-isolation' : 'host-no-isolation', level: can ? 'setup' : 'blocker', data: { ...f.data, host } });
      } else if (f.id === 'wasm-type' && packed.has(f.file)) {
        continue; // The setting for the packed file covers its type too.
      } else if (f.id === 'not-compressed') {
        continue; // Most hosts compress while sending. That shows only online.
      } else if (f.id === 'missing') {
        const wanted = decodeURIComponent(f.file.asset.url.pathname).slice(1);
        const actual = names.find((n) => n !== wanted && n.toLowerCase() === wanted.toLowerCase());
        const hidden = host === 'github-pages' && names.includes(wanted);
        out.push({ ...f, data: { ...f.data, rootPath: false, underscore: hidden, actual } });
      } else out.push(f);
    }
    for (const file of files) {
      const { ref, certain, kind, url } = file.asset;
      if (certain && kind === 'wasm' && url.pathname.endsWith('.wasm') && MAY_NOT_KNOW_WASM.has(host)) {
        out.push({ id: 'host-wasm-type', level: 'warning', file, data: {} });
      }
      if (certain && ref.startsWith('/') && !ref.startsWith('//')) {
        out.push({ id: 'absolute-path', level: host === 'itch' ? 'blocker' : 'warning', file, data: { host } });
      }
    }
    if (page.external.length) out.push({ id: 'external-files', level: 'note', file: null, data: { count: page.external.length } });
    return out;
  };
}

/**
 * Check an export before it is uploaded.
 *
 * @param {string} dir folder that holds index.html
 * @param {{ host?: string }} [options] where it is going to be uploaded
 */
export async function checkFolder(dir, { host } = {}) {
  const root = await realpath(dir);
  const files = await listFiles(root);
  const names = files.map((f) => f.name);
  if (!names.includes('index.html')) {
    const found = names.filter((n) => /(^|\/)index\.html$/i.test(n)).sort((a, b) => a.length - b.length)[0] ?? null;
    return {
      url: dir, gameUrl: dir, folder: dir, embeddedIn: null, engine: null, threads: false, host: host ?? null, files: [], fixes: [],
      findings: [{ id: 'no-index', level: 'blocker', files: [], data: { found } }], ok: false,
    };
  }
  const jekyll = host === 'github-pages' && !names.includes('.nojekyll');
  const server = await serveFolder(root, {
    unpack: KNOWS_COMPRESSION.has(host),
    hide: (p) => jekyll && /\/_/.test(p),
  });
  let report;
  try {
    const origin = `http://localhost:${server.address().port}`;
    report = await check(`${origin}/`, { host, trustTypedHost: true, sameOriginOnly: true, refine: forHost(host, names) });
    const local = (href) => (href.startsWith(`${origin}/`) ? decodeURIComponent(href.slice(origin.length + 1).split(/[?#]/)[0]) || 'index.html' : href);
    for (const f of report.files) f.url = local(f.url);
    for (const f of report.findings) {
      f.files = f.files.map(local);
      delete f.data.parentUrl;
    }
  } finally {
    await stop(server);
  }
  report.findings.unshift(...limitFindings(files, host));
  report.ok = !report.findings.some((f) => f.level === 'blocker');
  return { ...report, url: dir, gameUrl: dir, folder: dir };
}

/**
 * Save the settings next to the game, for hosts that read them from there.
 * An existing file is never changed.
 *
 * @returns {Promise<{ file: string, result: 'written'|'same'|'exists' }[]>}
 */
export async function writeFixes(report) {
  const out = [];
  for (const fix of report.fixes) {
    if (!fix.code || !WRITABLE.has(fix.file)) continue;
    const file = path.join(report.folder, fix.file);
    try {
      await writeFile(file, `${fix.code}\n`, { flag: 'wx' });
      out.push({ file: fix.file, result: 'written' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const old = await readFile(file, 'utf8');
      out.push({ file: fix.file, result: old.replace(/\r\n/g, '\n').includes(fix.code) ? 'same' : 'exists' });
    }
  }
  return out;
}
