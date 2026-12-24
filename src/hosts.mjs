// Recognises the host and writes the settings that fix what was found.
//
// tested: 'server'  the output was loaded into the real server program and the
//                   check passed afterwards (test/servers.test.mjs)
//         'docs'    written from the host's own documentation, not tried there
import { detectors } from './host-detect.mjs';

export const HOSTS = {
  nginx: { name: 'nginx', tested: 'server' },
  apache: { name: 'Apache / LiteSpeed (.htaccess)', tested: 'server' },
  caddy: { name: 'Caddy', tested: 'server' },
  netlify: { name: 'Netlify', tested: 'docs' },
  'cloudflare-pages': { name: 'Cloudflare Pages', tested: 'docs' },
  vercel: { name: 'Vercel', tested: 'docs' },
  firebase: { name: 'Firebase Hosting', tested: 'docs' },
  'github-pages': { name: 'GitHub Pages', tested: 'docs' },
  itch: { name: 'itch.io', tested: 'docs' },
};

export function detectHost(url, headers) {
  return detectors.find(([, test]) => test(url.hostname.toLowerCase(), headers))?.[0] ?? null;
}

const TYPES = { wasm: 'application/wasm', js: 'application/javascript', data: 'application/octet-stream' };
const ISOLATION = [['Cross-Origin-Opener-Policy', 'same-origin'], ['Cross-Origin-Embedder-Policy', 'require-corp']];

const has = (report, id) => report.findings.some((f) => f.id === id);

function needsOf(report) {
  const encodings = new Set();
  for (const f of report.findings) {
    if (f.id !== 'encoding-missing' && f.id !== 'host-encoding' && f.id !== 'encoding-double' && f.id !== 'unityweb-slow') continue;
    for (const href of f.files) {
      const name = new URL(href).pathname.toLowerCase();
      if (name.endsWith('.br')) encodings.add('br');
      else if (name.endsWith('.gz')) encodings.add('gz');
      else if (name.endsWith('.unityweb')) encodings.add(`unityweb:${f.data.encoding}`);
    }
  }
  return {
    encodings: [...encodings],
    wasmType: has(report, 'wasm-type') || has(report, 'host-wasm-type'),
    jsType: has(report, 'script-type'),
    isolation: has(report, 'isolation-missing') || has(report, 'host-isolation') || has(report, 'host-no-isolation') || has(report, 'isolation-worker'),
  };
}

/** [suffix, content type or null, encoding or null] */
function fileRules(needs) {
  const rules = [];
  for (const e of needs.encodings) {
    if (e.startsWith('unityweb:')) {
      const encoding = e.split(':')[1];
      rules.push(['.wasm.unityweb', TYPES.wasm, encoding], ['.framework.js.unityweb', TYPES.js, encoding], ['.data.unityweb', TYPES.data, encoding]);
      continue;
    }
    const encoding = e === 'gz' ? 'gzip' : 'br';
    rules.push([`.wasm.${e}`, TYPES.wasm, encoding], [`.js.${e}`, TYPES.js, encoding], [`.data.${e}`, TYPES.data, encoding]);
    if (e === 'br' || e === 'gz') rules.push([`.pck.${e}`, TYPES.data, encoding], [`.symbols.json.${e}`, TYPES.data, encoding]);
  }
  if (needs.wasmType) rules.push(['.wasm', TYPES.wasm, null]);
  if (needs.jsType) rules.push(['.js', TYPES.js, null], ['.mjs', TYPES.js, null]);
  return rules;
}

const escapeDots = (suffix) => suffix.replace(/\./g, '\\.');

function nginx(needs) {
  const isolation = ISOLATION.map(([k, v]) => `add_header ${k} ${v} always;`);
  const lines = [];
  if (needs.isolation) lines.push(...isolation, '');
  for (const [suffix, type, encoding] of fileRules(needs)) {
    lines.push(`location ~ ${escapeDots(suffix)}$ {`, `    types { } default_type ${type};`);
    if (encoding) lines.push('    gzip off;', `    add_header Content-Encoding ${encoding};`);
    // add_header is only inherited by blocks that have none of their own.
    if (needs.isolation && encoding) lines.push(...isolation.map((l) => `    ${l}`));
    lines.push('}', '');
  }
  return {
    file: 'nginx.conf',
    where: 'nginx',
    code: lines.join('\n').trimEnd(),
    after: 'nginx -t && nginx -s reload',
  };
}

function apache(needs) {
  const lines = [];
  if (needs.encodings.length) {
    const ext = [...new Set(needs.encodings.filter((e) => !e.startsWith('unityweb')).map((e) => `.${e}`))].join(' ');
    // Apache reads .br as "in Breton" and may already label .gz by itself.
    if (ext) lines.push(`RemoveLanguage ${ext}`, `RemoveEncoding ${ext}`, '');
  }
  if (needs.isolation) lines.push(...ISOLATION.map(([k, v]) => `Header always set ${k} ${v}`), '');
  for (const [suffix, type, encoding] of fileRules(needs)) {
    lines.push(`<FilesMatch "${escapeDots(suffix)}$">`, `    ForceType ${type}`);
    if (encoding) lines.push('    SetEnv no-gzip 1', '    SetEnv no-brotli 1', `    Header set Content-Encoding ${encoding}`);
    lines.push('</FilesMatch>');
  }
  return { file: '.htaccess', where: 'apache', code: lines.join('\n').trimEnd(), after: 'a2enmod headers && systemctl reload apache2' };
}

function caddy(needs) {
  const lines = [];
  if (needs.isolation) lines.push('header {', ...ISOLATION.map(([k, v]) => `    ${k} ${v}`), '}', '');
  for (const [suffix, type, encoding] of fileRules(needs)) {
    const name = `@s90${suffix.replace(/\./g, '_')}`;
    lines.push(`${name} path *${suffix}`, `header ${name} {`, `    Content-Type ${type}`);
    if (encoding) lines.push(`    Content-Encoding ${encoding}`);
    lines.push('}');
  }
  return { file: 'Caddyfile', where: 'caddy', code: lines.join('\n').trimEnd(), after: 'caddy reload' };
}

// Used where Content-Encoding is off the table: types and isolation only.
const withoutEncoding = (needs) => ({ ...needs, encodings: [] });

function folderOf(report, kinds) {
  const file = report.files.find((f) => kinds.includes(f.kind) && f.certain && new URL(f.url).origin === new URL(report.gameUrl).origin);
  return file ? new URL(file.url).pathname.replace(/[^/]*$/, '') : '/';
}

function headersFile(needs, report) {
  const lines = [];
  if (needs.isolation) lines.push('/*', ...ISOLATION.map(([k, v]) => `  ${k}: ${v}`));
  for (const [suffix, type] of fileRules(withoutEncoding(needs))) {
    lines.push(`${folderOf(report, [suffix === '.wasm' ? 'wasm' : 'js'])}*${suffix}`, `  Content-Type: ${type}`);
  }
  return lines.length ? { file: '_headers', where: 'headers-file', code: lines.join('\n') } : null;
}

function jsonHeaders(needs, { all, file }) {
  const pair = ([key, value]) => ({ key, value });
  const headers = [];
  if (needs.isolation) headers.push({ source: all, headers: ISOLATION.map(pair) });
  for (const [suffix, type, encoding] of fileRules(needs)) {
    headers.push({ source: file(suffix), headers: [['Content-Type', type], ...(encoding ? [['Content-Encoding', encoding]] : [])].map(pair) });
  }
  return headers;
}

function vercel(needs) {
  const headers = jsonHeaders(needs, { all: '/(.*)', file: (s) => `/(.*)${escapeDots(s)}` });
  return headers.length ? { file: 'vercel.json', where: 'vercel', code: JSON.stringify({ headers }, null, 2) } : null;
}

function firebase(needs) {
  const headers = jsonHeaders(withoutEncoding(needs), { all: '**', file: (s) => `**/*${s}` });
  return headers.length ? { file: 'firebase.json', where: 'firebase', code: JSON.stringify({ hosting: { headers } }, null, 2) } : null;
}

function headerTable(needs) {
  const lines = [];
  if (needs.isolation) lines.push(...ISOLATION.map(([k, v]) => `*  ${k}: ${v}`));
  for (const [suffix, type, encoding] of fileRules(needs)) {
    lines.push(`*${suffix}  Content-Type: ${type}`);
    if (encoding) lines.push(`*${suffix}  Content-Encoding: ${encoding}`);
  }
  return { file: null, where: 'unknown', code: lines.join('\n') };
}

const CONFIG = {
  nginx, apache, caddy, vercel, firebase,
  netlify: headersFile,
  'cloudflare-pages': headersFile,
};
// Netlify's docs list Content-Encoding as a header you cannot set. Cloudflare's
// do not say. On Firebase, people report that setting it does nothing.
const NO_ENCODING = new Set(['netlify', 'cloudflare-pages', 'firebase', 'github-pages', 'itch']);
const NO_ISOLATION = new Set(['github-pages', 'itch']);

/**
 * @returns {{ host: string|null, tested: string|null, file?: string|null, where?: string,
 *   code?: string, after?: string, step?: string }[]} config to paste, or a
 *   named step (text in text.mjs) where the host has no such setting
 */
export function fixesFor(report) {
  const needs = needsOf(report);
  const { host } = report;
  const tested = HOSTS[host]?.tested ?? null;
  const fixes = [];
  if (needs.encodings.length || needs.wasmType || needs.jsType || needs.isolation) {
    const config = host ? CONFIG[host]?.(needs, report) : headerTable(needs);
    if (config?.code) fixes.push({ host, tested, ...config });
  }
  const blockedEncoding = report.findings.some((f) => f.level === 'blocker' && (f.id === 'encoding-missing' || f.id === 'encoding-double' || f.id === 'host-no-encoding'));
  if (blockedEncoding && NO_ENCODING.has(host)) {
    fixes.push({ host, tested, step: report.engine === 'unity' ? 'unity-fallback' : 'upload-uncompressed' });
  }
  if (needs.isolation && NO_ISOLATION.has(host)) {
    fixes.push({ host, tested, step: host === 'itch' ? 'itch-isolation' : `no-threads-${report.engine ?? 'other'}` });
  }
  if ((blockedEncoding || has(report, 'host-encoding')) && host === 'vercel') fixes.push({ host, tested, step: 'vercel-recheck' });
  return fixes;
}
