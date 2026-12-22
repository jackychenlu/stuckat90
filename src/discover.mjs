// Reads a page the way a player's browser would and lists the files the game
// needs. Nothing on the page is executed.

const unescapeHtml = (text) => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#0?39;|&#x27;/gi, "'").replace(/&amp;/g, '&');

export function attributes(tag) {
  const out = {};
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const inside = tag.replace(/^<\w+/, '').replace(/\/?>$/, '');
  for (const m of inside.matchAll(pattern)) {
    out[m[1].toLowerCase()] ??= unescapeHtml(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

const stripComments = (html) => html.replace(/<!--[\s\S]*?-->/g, '');
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^'">])*>`, 'gi'))].map((m) => m[0]);

function resolve(ref, base) {
  try {
    const url = new URL(ref, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function kindOf(name) {
  const path = name.split(/[?#]/)[0].toLowerCase().replace(/\.(br|gz|unityweb)$/, '');
  if (path.endsWith('.wasm') || /\.wasm\.code$/.test(path)) return 'wasm';
  if (/\.m?js$/.test(path) || /\.wasm\.framework$/.test(path)) return 'js';
  if (path.endsWith('.pck')) return 'pck';
  if (path.endsWith('.json')) return 'json';
  return 'data';
}

/** Address, how the browser asks for it, and whether we are sure it is needed. */
const asset = (url, ref, load, extra = {}) => ({ url, ref, kind: kindOf(url.pathname), load, certain: true, ...extra });

function unityAssets(text, base) {
  const found = [];
  if (!/createUnityInstance|\bframeworkUrl\b|\.loader\.js/.test(text)) return found;
  const buildUrl = text.match(/\bbuildUrl\s*=\s*["'`]([^"'`]*)["'`]/)?.[1] ?? 'Build';
  const value = String.raw`\s*(buildUrl\s*\+\s*)?["'` + '`' + String.raw`]([^"'` + '`' + String.raw`]+)["'` + '`]';
  for (const key of ['loaderUrl', 'dataUrl', 'frameworkUrl', 'codeUrl', 'memoryUrl', 'workerUrl']) {
    const m = text.match(new RegExp(String.raw`\b${key}["']?\s*[:=]` + value));
    if (!m) continue;
    let ref = (m[1] ? buildUrl : '') + m[2];
    ref = ref.replace(/^\$\{buildUrl\}/, buildUrl);
    if (ref.includes('${') || ref.includes('{{{')) continue;
    const url = resolve(ref, base);
    if (url) found.push(asset(url, ref, key === 'loaderUrl' || key === 'frameworkUrl' ? 'script' : 'fetch', { role: key }));
  }
  return found;
}

function godotConfig(html) {
  const at = html.search(/\bGODOT_CONFIG\s*=\s*\{/);
  if (at < 0) return null;
  const start = html.indexOf('{', at);
  // Walk to the matching brace; the config is plain JSON on one line.
  let depth = 0;
  let quoted = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** File names mentioned inside a script. Useful, but not proof they get loaded. */
export function assetsInScript(source, base) {
  const found = [];
  for (const m of source.matchAll(/["'`]([^"'`\s\\]{1,200}?\.(?:wasm|pck|data)(?:\.(?:br|gz|unityweb))?)(?:\?[^"'`\s\\]*)?["'`]/g)) {
    if (/[${}*<>|]/.test(m[1]) || /^\.\w+(\.\w+)?$/.test(m[1])) continue;
    const url = resolve(m[1], base);
    if (url) found.push(asset(url, m[1], 'fetch', { certain: false }));
  }
  return found;
}

export function readPage(html, pageUrl) {
  const clean = stripComments(html);
  const baseHref = tags(clean, 'base').map(attributes).find((a) => a.href)?.href;
  const base = (baseHref && resolve(baseHref, pageUrl)) || pageUrl;

  const page = {
    engine: null,
    assets: [],
    iframes: [],
    metaCsp: tags(clean, 'meta').map(attributes)
      .filter((a) => a['http-equiv']?.toLowerCase() === 'content-security-policy' && a.content).map((a) => a.content),
    isolationWorker: /coi-serviceworker|enable-threads\.js/i.test(clean),
    threads: null,
    decompressionFallback: false,
  };

  for (const tag of tags(clean, 'script')) {
    const a = attributes(tag);
    if (!a.src || a.src.includes('{{{')) continue;
    if (a.type && !/^(module|text\/javascript|application\/javascript)$/i.test(a.type)) continue;
    const url = resolve(a.src, base);
    if (url) {
      page.assets.push(asset(url, a.src, a.type?.toLowerCase() === 'module' ? 'module' : 'script', {
        kind: 'js', crossorigin: 'crossorigin' in a,
      }));
    }
  }

  for (const tag of tags(clean, 'iframe')) {
    const a = attributes(tag);
    const url = a.src && resolve(a.src, base);
    if (url) page.iframes.push({ url, allow: a.allow ?? '' });
  }
  // itch.io keeps the player in an attribute until someone presses "Run game".
  for (const m of clean.matchAll(/\bdata-iframe="([^"]+)"/g)) {
    for (const tag of tags(unescapeHtml(m[1]), 'iframe')) {
      const a = attributes(tag);
      const url = a.src && resolve(a.src, base);
      if (url) page.iframes.unshift({ url, allow: a.allow ?? '' });
    }
  }

  const unity = unityAssets(clean, base);
  const legacyUnity = clean.match(/UnityLoader\.instantiate\(\s*[^,]+,\s*["']([^"']+\.json)["']/);
  const godot = godotConfig(clean);
  if (unity.length) {
    page.engine = 'unity';
    page.assets.push(...unity);
  } else if (legacyUnity) {
    page.engine = 'unity';
    const url = resolve(legacyUnity[1], base);
    if (url) page.assets.push(asset(url, legacyUnity[1], 'fetch', { manifest: true }));
  } else if (godot) {
    page.engine = 'godot';
    const flag = clean.match(/\bGODOT_THREADS_ENABLED\s*=\s*(true|false)/)?.[1];
    if (flag) page.threads = flag === 'true';
    if (godot.serviceWorker && godot.ensureCrossOriginIsolationHeaders) page.isolationWorker = true;
    const executable = godot.executable || 'index';
    const pack = godot.mainPack || `${executable}.pck`;
    for (const ref of [`${executable}.wasm`, pack]) {
      const url = resolve(ref, base);
      const expectedSize = godot.fileSizes?.[ref];
      if (url) page.assets.push(asset(url, ref, 'fetch', { expectedSize }));
    }
  }
  if (!page.engine) page.assets.push(...assetsInScript(clean, base));
  page.assets = dedupe(page.assets);
  return page;
}

/** Old Unity builds (2019 and earlier) list their files in Build/<name>.json. */
export function readUnityManifest(text, manifestUrl) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  const out = [];
  for (const key of ['dataUrl', 'wasmCodeUrl', 'wasmFrameworkUrl']) {
    const url = typeof json?.[key] === 'string' && resolve(json[key], manifestUrl);
    if (url) out.push(asset(url, json[key], key === 'wasmFrameworkUrl' ? 'script' : 'fetch', { role: key }));
  }
  return out;
}

export { unityAssets };

export function dedupe(assets) {
  const seen = new Map();
  for (const a of assets) {
    const key = a.url.href.split('#')[0];
    const old = seen.get(key);
    if (!old) seen.set(key, a);
    else seen.set(key, { ...a, ...old, certain: old.certain || a.certain, expectedSize: old.expectedSize ?? a.expectedSize });
  }
  return [...seen.values()];
}
