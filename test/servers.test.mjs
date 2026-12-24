// The proof that the advice works: start the real server program with a plain
// config, see the check fail, paste in exactly what stuckat90 printed, and see
// it pass. Skipped where a server is not installed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { check } from '../src/check.mjs';
import { checkFolder } from '../src/folder.mjs';
import { godotBuild, unityBuild } from './fixtures.mjs';

const find = (names) => names.flatMap((n) => [n, ...['/usr/sbin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'].map((d) => `${d}/${n}`)])
  .find((n) => (n.includes('/') ? existsSync(n) : false));
const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const apacheModules = ['/usr/lib/apache2/modules', '/usr/lib64/httpd/modules', '/usr/lib/httpd/modules'].find(existsSync);

const SERVERS = {
  nginx: {
    binary: find(['nginx']),
    // `compress` turns on the kind of blanket compression people paste in.
    config: ({ dir, port, fix, compress, noJsType, nested }) => ({
      'nginx.conf': `${process.getuid?.() === 0 ? 'user root;' : ''}
daemon off; pid ${dir}/nginx.pid; error_log ${dir}/error.log;
events {}
http {
  types { text/html html; ${noJsType ? '' : 'application/javascript js;'} ${compress ? 'application/gzip gz;' : ''} }
  default_type application/octet-stream;
  access_log off;
  client_body_temp_path ${dir}/t1; proxy_temp_path ${dir}/t2; fastcgi_temp_path ${dir}/t3; uwsgi_temp_path ${dir}/t4; scgi_temp_path ${dir}/t5;
  ${compress ? 'gzip on; gzip_types *; gzip_min_length 1;' : ''}
  server {
    listen 127.0.0.1:${port};
${nested ? `    location / {\n    root ${dir}/site;\n${fix ?? ''}\n    }` : `    root ${dir}/site;\n${fix ?? ''}`}
  }
}`,
    }),
    args: (dir) => ['-p', dir, '-c', `${dir}/nginx.conf`, '-e', `${dir}/error.log`],
  },
  apache: {
    binary: apacheModules && find(['apache2', 'httpd']),
    config: ({ dir, port, fix, compress, noJsType }) => {
      const wanted = ['mpm_event', 'authz_core', 'mime', 'dir', 'headers', 'env', 'filter', 'deflate', 'negotiation'];
      const load = wanted.filter((m) => existsSync(`${apacheModules}/mod_${m}.so`)).map((m) => `LoadModule ${m}_module ${apacheModules}/mod_${m}.so`);
      return {
        'httpd.conf': `ServerRoot ${dir}
ServerName localhost
Listen 127.0.0.1:${port}
PidFile ${dir}/httpd.pid
ErrorLog ${dir}/error.log
${load.join('\n')}
${process.getuid?.() === 0 ? 'User www-data\nGroup www-data' : ''}
TypesConfig /dev/null
AddType text/html .html
${noJsType ? '' : 'AddType application/javascript .js'}
AddLanguage br .br
AddType application/x-gzip .gz
DirectoryIndex index.html
DocumentRoot ${dir}/site
<Directory ${dir}/site>
  AllowOverride FileInfo
  Require all granted
  ${compress ? 'SetOutputFilter DEFLATE' : ''}
</Directory>`,
        ...(fix ? { 'site/.htaccess': fix } : {}),
      };
    },
    args: (dir) => ['-X', '-f', `${dir}/httpd.conf`],
  },
  caddy: {
    binary: find(['caddy']),
    config: ({ dir, port, fix, compress }) => ({
      Caddyfile: `{
  admin off
  auto_https off
}
http://localhost:${port} {
  bind 127.0.0.1
  root * ${dir}/site
  ${compress ? 'encode gzip' : ''}
  file_server
${fix ?? ''}
}`,
    }),
    args: (dir) => ['run', '--config', `${dir}/Caddyfile`, '--adapter', 'caddyfile'],
  },
};

async function withServer(server, options, files, work) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'stuckat90-'));
  await chmod(dir, 0o755);
  const port = await freePort();
  let child;
  let log = '';
  try {
    for (const [name, body] of Object.entries(files)) {
      const target = path.join(dir, 'site', name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, body);
    }
    for (const [name, body] of Object.entries(server.config({ dir, port, ...options }))) await writeFile(path.join(dir, name), body);
    child = spawn(server.binary, server.args(dir), { env: { ...process.env, HOME: dir, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { log += d; });
    child.stderr.on('data', (d) => { log += d; });
    const url = `http://localhost:${port}/`;
    for (let i = 0; ; i++) {
      if (child.exitCode !== null || i > 100) assert.fail(`server did not start:\n${log}`);
      if (await fetch(url).then((r) => r.arrayBuffer(), () => null)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    return await work(url);
  } finally {
    if (child && child.exitCode === null) {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill('SIGTERM');
      await gone;
    }
    await rm(dir, { recursive: true, force: true });
  }
}

// A second opinion that shares no code with the checker: Node's own fetch
// undoes Content-Encoding, and compileStreaming insists on the right type.
async function reallyLoads(url, files) {
  for (const name of Object.keys(files)) {
    const res = await fetch(url + name);
    assert.equal(res.status, 200, name);
    if (/\.wasm/.test(name)) await WebAssembly.compileStreaming(res);
    else if (/\.data/.test(name)) assert.match(await res.text(), /^UnityWebData1\.0/);
    else if (/framework\.js/.test(name)) assert.match(await res.text(), /^function unityFramework/);
    else await res.arrayBuffer();
  }
}

const CASES = [
  ['Unity Brotli build', unityBuild({ ext: 'br' }), {}, 'encoding-missing'],
  ['Unity gzip build', unityBuild({ ext: 'gz' }), {}, 'encoding-missing'],
  ['Unity Brotli build with threads', unityBuild({ ext: 'br', threads: true }), {}, 'isolation-missing'],
  ['Godot build with threads', godotBuild({ threads: true }), {}, 'isolation-missing'],
  ['Unity Brotli build, everything compressed on the fly', unityBuild({ ext: 'br' }), { compress: true }, { nginx: 'encoding-double', apache: 'encoding-double', caddy: 'encoding-missing' }],
  ['Unity gzip build, everything compressed on the fly', unityBuild({ ext: 'gz' }), { compress: true }, null],
  ['Unity build with Decompression Fallback', unityBuild({ ext: 'unityweb' }), { ok: true }, 'unityweb-slow'],
  ['module script without a type', {
    'index.html': Buffer.from('<!doctype html><script type="module" src="game.js"></script>'),
    'game.js': Buffer.from('console.log("game")\n'),
  }, { noJsType: true, not: 'caddy' }, 'script-type'], // Caddy always knows .js
  ['config pasted into an existing location block', unityBuild({ ext: 'br', threads: true }), { nested: true, only: 'nginx' }, 'encoding-missing'],
];

for (const [id, server] of Object.entries(SERVERS)) {
  describe(id, { skip: server.binary ? false : `${id} is not installed` }, () => {
    for (const [title, files, options, expected] of CASES) {
      if (options.not === id || (options.only && options.only !== id)) continue;
      test(title, async () => {
        const broken = await withServer(server, options, files, (url) => check(url, { trustTypedHost: true }));
        assert.equal(broken.host, id, 'recognises the server');
        assert.equal(broken.ok, Boolean(options.ok));
        const wanted = typeof expected === 'object' && expected ? expected[id] : expected;
        if (wanted) assert.ok(broken.findings.some((f) => f.id === wanted), JSON.stringify(broken.findings));
        const [fix] = broken.fixes;
        assert.equal(fix.tested, 'server');
        await withServer(server, { ...options, fix: fix.code }, files, async (url) => {
          const fixed = await check(url, { trustTypedHost: true });
          assert.deepEqual(fixed.findings, [], `still wrong with:\n${fix.code}`);
          await reallyLoads(url, files);
          const gone = await fetch(`${url}Build/nope.wasm.br`);
          assert.equal(gone.status, 404);
          await gone.text(); // throws if the error page claims to be Brotli
        });
      });
    }
    // The other direction: settings printed before anything was online.
    for (const [title, files] of CASES.filter(([, , options]) => !Object.keys(options).length)) {
      test(`${title}, settings from the folder check`, async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'stuckat90-'));
        try {
          for (const [name, body] of Object.entries(files)) {
            await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
            await writeFile(path.join(dir, name), body);
          }
          const { fixes: [fix] } = await checkFolder(dir, { host: id });
          await withServer(server, { fix: fix.code }, files, async (url) => {
            const online = await check(url, { trustTypedHost: true });
            assert.deepEqual(online.findings.filter((f) => f.level === 'blocker'), [], `still wrong with:\n${fix.code}`);
            assert.deepEqual(online.findings, []);
            await reallyLoads(url, files);
          });
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      });
    }
  });
}
