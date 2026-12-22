// Tiny stand-ins for real game exports. They have the same file names, page
// markup and first bytes, but no engine code.
import http from 'node:http';
import zlib from 'node:zlib';

const section = (id, bytes) => [id, bytes.length, ...bytes];
const name = (s) => [s.length, ...Buffer.from(s)];
const WASM_HEAD = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];

/** A valid module: exports add(i32, i32). Threaded: imports a shared memory. */
export function wasm({ threads = false, padding = 0 } = {}) {
  const memory = threads
    ? section(2, [1, ...name('env'), ...name('memory'), 2, 3, 1, 1])
    : section(5, [1, 0, 1]);
  const pad = padding ? [Buffer.from([0]), leb(padding + 4), Buffer.from(name('pad')), filler(padding)] : [];
  const parts = {
    type: section(1, [1, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]),
    func: section(3, [1, 0]),
    exp: section(7, [1, ...name('add'), 0, 0]),
    code: section(10, [1, 7, 0, 0x20, 0, 0x20, 1, 0x6a, 0x0b]),
  };
  const order = threads
    ? [...WASM_HEAD, ...parts.type, ...memory, ...parts.func, ...parts.exp, ...parts.code]
    : [...WASM_HEAD, ...parts.type, ...parts.func, ...memory, ...parts.exp, ...parts.code];
  return Buffer.concat([Buffer.from(order), ...pad]);
}

function leb(n) {
  const out = [];
  do {
    out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n >>>= 7;
  } while (n);
  return Buffer.from(out);
}

// Servers skip very small files when compressing, so these must stay above a
// few kB even after packing. The filler is noise, but the same noise each time.
let seed = 7;
const filler = (n) => Buffer.from(Array.from({ length: n }, () => (seed = (seed * 48271) % 2147483647) & 255));
const FRAMEWORK = Buffer.from(`function unityFramework(Module) { return "${filler(3000).toString('hex')}"; }\n`);
const DATA = Buffer.concat([Buffer.from('UnityWebData1.0\0'), filler(4000)]);
export const pack = { br: (b) => zlib.brotliCompressSync(b), gz: (b) => zlib.gzipSync(b), '': (b) => b, unityweb: (b) => zlib.gzipSync(b) };

/** File name -> bytes, laid out like a Unity 2020+ web build. */
export function unityBuild({ ext = 'br', threads = false } = {}) {
  const dot = ext ? `.${ext}` : '';
  const html = `<!DOCTYPE html><html><body><canvas id="unity-canvas"></canvas><script>
      var buildUrl = "Build";
      var loaderUrl = buildUrl + "/game.loader.js";
      var config = {
        dataUrl: buildUrl + "/game.data${dot}",
        frameworkUrl: buildUrl + "/game.framework.js${dot}",${threads ? '\n        workerUrl: buildUrl + "/game.worker.js",' : ''}
        codeUrl: buildUrl + "/game.wasm${dot}",
        streamingAssetsUrl: "StreamingAssets",
        productName: "Game",
      };
      var script = document.createElement("script");
      script.src = loaderUrl;
      script.onload = () => { createUnityInstance(canvas, config, () => {}); };
      document.body.appendChild(script);
    </script></body></html>`;
  return {
    'index.html': Buffer.from(html),
    'Build/game.loader.js': Buffer.from('function createUnityInstance() {}\n'),
    [`Build/game.data${dot}`]: pack[ext](DATA),
    [`Build/game.framework.js${dot}`]: pack[ext](FRAMEWORK),
    [`Build/game.wasm${dot}`]: pack[ext](wasm({ threads, padding: 3000 })),
    ...(threads ? { 'Build/game.worker.js': Buffer.from('self.onmessage = () => {};\n') } : {}),
  };
}

/** Laid out like a Godot 4.3+ web export. */
export function godotBuild({ threads = false, pwa = false } = {}) {
  const code = wasm({ threads });
  const pck = Buffer.concat([Buffer.from('GDPC'), Buffer.alloc(2000, 7)]);
  const config = {
    args: [], canvasResizePolicy: 2, ensureCrossOriginIsolationHeaders: true, executable: 'index', experimentalVK: false,
    fileSizes: { 'index.pck': pck.length, 'index.wasm': code.length }, focusCanvas: true, gdextensionLibs: [],
    ...(pwa ? { serviceWorker: 'index.service.worker.js' } : {}),
  };
  return {
    'index.html': Buffer.from(`<!DOCTYPE html><html><body><canvas id="canvas"></canvas><script src="index.js"></script><script>
const GODOT_CONFIG = ${JSON.stringify(config)};
const GODOT_THREADS_ENABLED = ${threads};
const engine = new Engine(GODOT_CONFIG);
</script></body></html>`),
    'index.js': Buffer.from('class Engine {}\n'),
    'index.wasm': code,
    'index.pck': pck,
  };
}

export const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', wasm: 'application/wasm', json: 'application/json' };
const PLAIN = 'application/octet-stream';

/** The headers a correctly set up server would send for this file. */
export function rightHeaders(file) {
  const encoding = file.endsWith('.br') ? 'br' : file.endsWith('.gz') ? 'gzip' : null;
  const type = TYPES[file.replace(/\.(br|gz)$/, '').split('.').pop()] ?? PLAIN;
  return { 'content-type': type, ...(encoding ? { 'content-encoding': encoding } : {}) };
}

/**
 * Serve files with whatever mistakes `spoil(file, answer)` puts in.
 * answer = { status, headers, body }; change it in place.
 */
export async function host(files, spoil = () => {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers });
    let file = decodeURIComponent(req.url.split('?')[0]).slice(1);
    if (file === '' || file.endsWith('/')) file += 'index.html';
    const answer = files[file]
      ? { status: 200, headers: rightHeaders(file), body: files[file] }
      : { status: 404, headers: { 'content-type': 'text/html' }, body: Buffer.from('<!doctype html><title>404</title>') };
    spoil(file, answer, req);
    res.writeHead(answer.status, { ...answer.headers, 'content-length': answer.body.length });
    res.end(answer.body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { url: `http://localhost:${port}/`, port, requests, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
