// A small HTTP reader that keeps what fetch() hides: the raw, still-compressed
// bytes and the exact headers. It reads the start of a file and hangs up.
import http from 'node:http';
import https from 'node:https';

export const isLocalHost = (host) =>
  /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/i.test(host);

/** Browsers treat https and loopback as secure contexts. */
export const isSecureUrl = (url) => url.protocol === 'https:' || isLocalHost(url.hostname);

/** Browsers only offer Brotli where the connection is secure. */
export const acceptEncodingFor = (url) => (isSecureUrl(url) ? 'gzip, deflate, br' : 'gzip, deflate');

function once(url, { guard, headers, maxBytes, timeout }) {
  return new Promise((resolve, reject) => {
    guard.checkUrl(url);
    const client = url.protocol === 'https:' ? https : http;
    const chunks = [];
    let size = 0;
    let settled = false;
    const deadline = setTimeout(() => fail(Object.assign(new Error('Timed out'), { code: 'TIMEOUT' })), timeout);
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      req.destroy();
      reject(error);
    };
    const req = client.request(url, {
      method: 'GET',
      lookup: guard.lookup,
      headers: { 'user-agent': 'stuckat90/0.1', accept: '*/*', 'accept-encoding': acceptEncodingFor(url), ...headers },
    });
    req.on('error', fail);
    req.on('response', (res) => {
      const done = (complete) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        const response = { url, status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), complete };
        if (!complete) req.destroy();
        resolve(response);
      };
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return done(false);
      res.on('data', (chunk) => {
        chunks.push(chunk);
        size += chunk.length;
        if (size >= maxBytes) done(false);
      });
      res.on('end', () => done(true));
      res.on('error', fail);
    });
    req.end();
  });
}

export async function get(start, { guard, headers = {}, maxBytes = 256 * 1024, timeout = 15000, maxRedirects = 5 }) {
  let url = new URL(start);
  const redirects = [];
  for (;;) {
    const res = await once(url, { guard, headers, maxBytes, timeout });
    if (!(res.status >= 300 && res.status < 400 && res.headers.location)) return { ...res, redirects };
    if (redirects.length >= maxRedirects) throw Object.assign(new Error('Too many redirects'), { code: 'TOO_MANY_REDIRECTS' });
    redirects.push(url.href);
    url = new URL(res.headers.location, url);
  }
}
