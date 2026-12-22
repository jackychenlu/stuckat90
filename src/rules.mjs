// Each rule compares what the server sent with what a browser will accept.
// blocker = the game cannot start. warning = it may start, but slower or not
// everywhere. note = worth knowing, nothing to fix.
import { isSecureUrl, isLocalHost } from './net.mjs';

const MB = 1024 * 1024;
const JS_TYPES = /^(application|text)\/(x-)?(java|ecma)script$|^text\/(javascript1\.[0-5]|jscript|livescript)$/;

const mimeEssence = (header) => String(header ?? '').split(';')[0].trim().toLowerCase();
const token = (header) => String(header ?? '').split(';')[0].trim().toLowerCase();

export function isolationOf(headers) {
  return {
    coop: token(headers['cross-origin-opener-policy']),
    coep: token(headers['cross-origin-embedder-policy']),
    corp: token(headers['cross-origin-resource-policy']),
  };
}
const goodCoep = (coep) => coep === 'require-corp' || coep === 'credentialless';

/** Findings about one downloaded file. */
export function checkFile(file, page) {
  const { asset, res, decoded, error } = file;
  const out = [];
  const add = (id, level, data = {}) => out.push({ id, level: asset.certain || level === 'note' ? level : 'warning', file, data });

  if (page.url.protocol === 'https:' && asset.url.protocol === 'http:' && !isLocalHost(asset.url.hostname)) {
    add('mixed-content', 'blocker');
    return out;
  }
  if (error) {
    add(error.code === 'BLOCKED_ADDRESS' ? 'private-address' : 'file-unreachable', 'blocker', { reason: error.code ?? error.message });
    return out;
  }
  if (res.status === 404 || res.status === 410) {
    const inSubfolder = page.url.pathname.replace(/[^/]*$/, '') !== '/';
    add('missing', 'blocker', {
      status: res.status,
      rootPath: asset.ref.startsWith('/') && !asset.ref.startsWith('//') && inSubfolder,
      underscore: page.url.hostname.endsWith('.github.io') && /\/_/.test(asset.url.pathname),
    });
    return out;
  }
  if (res.status >= 400) {
    add('http-error', 'blocker', { status: res.status });
    return out;
  }

  const type = res.headers['content-type'] ?? '';
  const essence = mimeEssence(type);
  const name = asset.url.pathname.toLowerCase();
  const fallback = name.endsWith('.unityweb');
  const { declared } = decoded;

  if (declared.includes('br') && !isSecureUrl(res.url)) add('brotli-over-http', 'blocker');
  else if (name.endsWith('.br') && !declared.length && decoded.leftover === 'br' && !isSecureUrl(res.url)) add('brotli-over-http', 'blocker');

  if (!decoded.ok) {
    add('encoding-wrong', 'blocker', { declared: declared.join(', '), actual: decoded.actual });
    return out;
  }
  if (decoded.kind === 'html') {
    add('html-instead', 'blocker', { type });
    return out;
  }
  if (decoded.kind === 'lfs-pointer') {
    add('lfs-pointer', 'blocker');
    return out;
  }
  if (decoded.kind === 'empty' && !decoded.opaque) {
    add('empty', 'blocker');
    return out;
  }

  if (decoded.leftover && fallback) {
    // Unity's own loader unpacks these, so a missing header only costs time.
    add('unityweb-slow', 'warning', { encoding: decoded.leftover });
  } else if (decoded.leftover && declared.length) {
    add('encoding-double', 'blocker', { declared: declared.join(', '), encoding: decoded.leftover });
  } else if (decoded.leftover) {
    // Outside Unity, a page might unpack a .gz by itself. Only engines whose
    // loader we know get the hard verdict.
    const sure = page.engine || asset.load !== 'fetch';
    add('encoding-missing', sure ? 'blocker' : 'warning', { encoding: decoded.leftover });
  }

  if (asset.kind === 'wasm') {
    // The spec allows no parameters either: "application/wasm; charset=utf-8" fails.
    if (type.trim().toLowerCase() !== 'application/wasm' && !(fallback && decoded.leftover)) add('wasm-type', 'warning', { type });
  } else if (asset.load === 'module' || asset.load === 'script') {
    const nosniff = token(res.headers['x-content-type-options']) === 'nosniff';
    const refused = asset.load === 'module' || nosniff
      ? !JS_TYPES.test(essence)
      : /^(image|audio|video)\//.test(essence) || essence === 'text/csv';
    if (refused) add('script-type', 'blocker', { type, module: asset.load === 'module', nosniff });
  }

  const length = Number(res.headers['content-length']) || (res.complete ? res.body.length : 0);
  if (!declared.length && !decoded.leftover) {
    if ((asset.kind === 'wasm' || asset.kind === 'js') && length > MB) add('not-compressed', 'warning', { size: length });
    if (asset.expectedSize && length && length !== asset.expectedSize) {
      add('size-mismatch', 'warning', { size: length, expected: asset.expectedSize });
    }
  }

  if (res.url.origin !== page.url.origin) {
    const allow = String(res.headers['access-control-allow-origin'] ?? '').trim();
    const usesCors = asset.load === 'fetch' || asset.load === 'module' || asset.crossorigin;
    if (usesCors) {
      if (allow !== '*' && allow !== page.url.origin) add('cors-missing', 'blocker', { origin: page.url.origin, allow });
    } else if (isolationOf(page.headers).coep === 'require-corp') {
      const { corp } = isolationOf(res.headers);
      if (corp !== 'cross-origin' && corp !== 'same-site') add('corp-missing', 'blocker');
    }
  }
  return out;
}

/** Findings about the page itself and about threads. */
export function checkPage(page, parent, files) {
  const out = [];
  const add = (id, level, data = {}) => out.push({ id, level, file: null, data });
  const headers = page.headers;

  if (parent) {
    const policy = String(headers['content-security-policy'] ?? '');
    const frameOptions = token(headers['x-frame-options']);
    const sameOrigin = page.url.origin === parent.url.origin;
    if (!/frame-ancestors/i.test(policy) && (frameOptions === 'deny' || (frameOptions === 'sameorigin' && !sameOrigin))) {
      add('frame-refused', 'blocker', { value: headers['x-frame-options'] });
    }
  }

  const hasWasm = files.some((f) => f.asset.kind === 'wasm' && f.asset.certain);
  const policies = [headers['content-security-policy'], ...page.metaCsp].filter(Boolean).join(',').split(',');
  if (hasWasm && policies.some(refusesWasm)) add('csp-wasm', 'blocker');

  const threaded = files.find((f) => f.threads === true);
  const threads = threaded ? true : page.threads ?? files.some((f) => f.asset.role === 'workerUrl');
  if (page.engine === 'godot' && page.threads !== null && !threads && !isSecureUrl(page.url)) add('godot-insecure', 'blocker');
  if (threads) {
    const own = isolationOf(headers);
    const top = parent ? isolationOf(parent.headers) : own;
    const missing = [];
    if (top.coop !== 'same-origin') missing.push('Cross-Origin-Opener-Policy: same-origin');
    if (!goodCoep(top.coep) || !goodCoep(own.coep)) missing.push('Cross-Origin-Embedder-Policy: require-corp');
    if (!isSecureUrl(page.url)) add('threads-insecure', 'blocker');
    else if (missing.length) {
      if (page.isolationWorker) add('isolation-worker', 'warning', { missing });
      else add('isolation-missing', 'blocker', { missing, embedded: Boolean(parent), parentUrl: parent?.url.href, coop: top.coop, coep: own.coep });
    } else if (parent && page.url.origin !== parent.url.origin && !/cross-origin-isolated/.test(page.allow ?? '')) {
      add('frame-not-isolated', 'blocker', { parentUrl: parent.url.href });
    }
  }
  return { findings: out, threads: Boolean(threads) };
}

function refusesWasm(policy) {
  const directives = new Map();
  for (const part of policy.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name && !directives.has(name.toLowerCase())) directives.set(name.toLowerCase(), values.map((v) => v.toLowerCase()));
  }
  const sources = directives.get('script-src') ?? directives.get('default-src');
  return Boolean(sources) && !sources.includes("'wasm-unsafe-eval'") && !sources.includes("'unsafe-eval'");
}
