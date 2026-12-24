import { createGuard } from './guard.mjs';
import { get, isLocalHost } from './net.mjs';
import { compressionOf, decodeBody, sniff, wasmUsesThreads } from './decode.mjs';
import { assetsInScript, dedupe, readPage, readUnityManifest, unityAssets } from './discover.mjs';
import { checkFile, checkPage } from './rules.mjs';
import { detectHost, fixesFor } from './hosts.mjs';

const MAX_FILES = 40;
const PARALLEL = 4;
const LEVELS = ['blocker', 'setup', 'warning', 'note'];

export function parseTarget(input) {
  let text = String(input ?? '').trim();
  if (!text) throw Object.assign(new Error('No URL given'), { code: 'BAD_URL' });
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const host = text.split(/[/:?#]/)[0];
    text = `${isLocalHost(host) ? 'http' : 'https'}://${text}`;
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw Object.assign(new Error('Not a URL'), { code: 'BAD_URL' });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw Object.assign(new Error('Not a web URL'), { code: 'BAD_URL' });
  url.username = '';
  url.password = '';
  url.hash = '';
  return url;
}

async function eachLimited(items, limit, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

async function loadPage(url, guard) {
  const res = await get(url, { guard, maxBytes: 2 * 1024 * 1024, headers: { accept: 'text/html,*/*;q=0.8' } });
  const decoded = await decodeBody(res.body, res.headers['content-encoding'], 'html');
  const html = decoded.plain.toString('utf8');
  return { ...readPage(html, res.url), url: res.url, status: res.status, headers: res.headers, decoded, redirects: res.redirects };
}

async function loadFile(asset, page, guard, wholeScripts) {
  if (page.url.protocol === 'https:' && asset.url.protocol === 'http:' && !isLocalHost(asset.url.hostname)) return { asset };
  const headers = {};
  if (asset.url.origin !== page.url.origin && (asset.load !== 'script' || asset.crossorigin)) headers.origin = page.url.origin;
  const maxBytes = (wholeScripts && asset.kind === 'js') || asset.manifest ? 4 * 1024 * 1024 : 256 * 1024;
  try {
    const res = await get(asset.url, { guard, headers, maxBytes });
    const decoded = await decodeBody(res.body, res.headers['content-encoding'], asset.kind);
    // An unknown file that is named .br and unpacks as Brotli is Brotli.
    if (decoded.ok && !decoded.leftover && !decoded.declared.length && asset.url.pathname.endsWith('.br')) {
      decoded.leftover = await compressionOf(decoded.plain, 'any');
    }
    const inner = decoded.inner ?? decoded.plain;
    decoded.kind = sniff(inner);
    return { asset, res, decoded, inner, threads: asset.kind === 'wasm' ? wasmUsesThreads(inner) : null };
  } catch (error) {
    return { asset, error };
  }
}

async function loadAll(page, guard, sameOriginOnly) {
  const files = [];
  const seen = new Set();
  const external = new Set();
  const here = (list) => list.filter((a) => {
    if (!sameOriginOnly || a.url.origin === page.url.origin) return true;
    external.add(a.url.href);
    return false;
  });
  let batch = here(page.assets);
  // Scripts can name more files, and those can only be found after reading them.
  for (let round = 0; round < 3 && batch.length; round++) {
    batch = batch.filter((a) => !seen.has(a.url.href)).slice(0, MAX_FILES - files.length);
    batch.forEach((a) => seen.add(a.url.href));
    const loaded = [];
    const wholeScripts = !page.engine;
    await eachLimited(batch, PARALLEL, async (a) => loaded.push(await loadFile(a, page, guard, wholeScripts)));
    loaded.sort((a, b) => batch.indexOf(a.asset) - batch.indexOf(b.asset));
    files.push(...loaded);
    const next = [];
    for (const file of loaded) {
      if (!file.res || file.res.status !== 200) continue;
      const text = () => file.inner.toString('utf8');
      if (file.asset.manifest) next.push(...readUnityManifest(text(), file.asset.url));
      else if (wholeScripts && file.asset.kind === 'js') {
        const unity = unityAssets(text(), page.url);
        if (unity.length > 1) {
          page.engine = 'unity';
          next.push(...unity);
        } else next.push(...assetsInScript(text(), file.asset.url));
      }
    }
    batch = here(dedupe(next));
  }
  page.external = [...external];
  return files;
}

const describeFile = ({ asset, res, decoded, error, threads }) => ({
  url: asset.url.href,
  kind: asset.kind,
  certain: asset.certain,
  status: res?.status ?? null,
  error: error ? error.code ?? error.message : null,
  contentType: res?.headers['content-type'] ?? null,
  contentEncoding: res?.headers['content-encoding'] ?? null,
  compressedWith: decoded?.leftover ?? null,
  contents: decoded?.kind ?? null,
  threads: threads ?? null,
});

/**
 * Check one game address.
 *
 * @param {string} input
 * @param {{ host?: string, trustTypedHost?: boolean }} [options]
 *   trustTypedHost: let the typed address be a private one (localhost, LAN).
 *   Leave it off for anything that takes addresses from other people.
 *   sameOriginOnly and refine are for folder.mjs: skip files on other servers,
 *   and reword the findings before they are grouped.
 */
export async function check(input, { host, trustTypedHost = false, sameOriginOnly = false, refine = (findings) => findings } = {}) {
  const target = parseTarget(input);
  const guard = createGuard(trustTypedHost ? [target.hostname] : []);
  const report = { url: target.href, gameUrl: target.href, embeddedIn: null, engine: null, threads: false, host: null, files: [], findings: [], fixes: [] };

  let page;
  try {
    page = await loadPage(target, guard);
  } catch (error) {
    const id = error.code === 'BLOCKED_ADDRESS' ? 'page-private' : 'page-unreachable';
    report.findings.push({ id, level: 'blocker', files: [], data: { reason: error.code ?? error.message } });
    return finish(report);
  }

  let parent = null;
  if (page.status === 200 && !page.engine && page.iframes.length) {
    const onItch = /(^|\.)itch\.io$/.test(page.url.hostname);
    for (const frame of page.iframes.slice(0, 2)) {
      if (sameOriginOnly && frame.url.origin !== page.url.origin) continue;
      if (page.url.protocol === 'https:' && frame.url.protocol === 'http:') continue;
      const inner = await loadPage(frame.url, guard).catch(() => null);
      if (inner && (inner.engine || onItch)) {
        parent = page;
        page = { ...inner, allow: frame.allow };
        break;
      }
    }
  }

  const elsewhere = sameOriginOnly && !page.engine ? page.iframes.filter(({ url }) => url.origin !== page.url.origin) : [];

  report.gameUrl = page.url.href;
  report.embeddedIn = parent?.url.href ?? null;
  report.host = host ?? detectHost(page.url, page.headers);
  const fail = (id, data) => {
    report.findings.push({ id, level: 'blocker', files: [], data });
    return finish(report);
  };
  if (page.status !== 200) return fail('page-status', { status: page.status });
  if (!page.decoded.ok) return fail('page-encoding', { declared: page.decoded.declared.join(', ') });
  const pageType = String(page.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (pageType && !['text/html', 'application/xhtml+xml'].includes(pageType)) return fail('page-type', { type: pageType });

  const files = await loadAll(page, guard, sameOriginOnly);
  // A game in a frame on another server was not looked at either. Say so, or the folder would seem ready.
  page.external.push(...elsewhere.map(({ url }) => url.href));
  const pageResult = checkPage(page, parent, files);
  report.engine = page.engine;
  report.threads = pageResult.threads;
  report.files = files.map(describeFile);
  const findings = [...files.flatMap((file) => checkFile(file, page)), ...pageResult.findings];
  if (!files.length) findings.push({ id: 'nothing-found', level: 'note', file: null, data: {} });
  report.findings = group(refine(findings, page, files));
  report.fixes = fixesFor(report);
  return finish(report);
}

// One wrong setting usually breaks several files. Say it once.
function group(findings) {
  const groups = new Map();
  for (const { id, level, file, data } of findings) {
    const key = `${id}|${level}|${data.encoding ?? ''}|${data.rootPath ?? ''}|${data.type ?? ''}|${data.actual ?? ''}`;
    if (!groups.has(key)) groups.set(key, { id, level, files: [], data });
    if (file) groups.get(key).files.push(file.asset.url.href);
  }
  return [...groups.values()];
}

function finish(report) {
  report.findings.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  report.ok = !report.findings.some((f) => f.level === 'blocker');
  return report;
}
