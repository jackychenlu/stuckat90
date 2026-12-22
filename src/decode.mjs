// Works out what a response body really is, whatever its headers claim.
import zlib from 'node:zlib';

const Z = zlib.constants;
const LIMIT = 2 * 1024 * 1024;

// Bodies are usually cut short on purpose, so every decoder here has to accept
// a stream that stops in the middle.
function inflate(kind, body) {
  if (!body.length) return null;
  return new Promise((resolve) => {
    const stream = kind === 'br'
      ? zlib.createBrotliDecompress()
      : kind === 'gzip' ? zlib.createGunzip() : zlib.createInflate();
    const out = [];
    let size = 0;
    let failed = false;
    const finish = () => {
      stream.destroy();
      resolve(failed ? null : Buffer.concat(out));
    };
    stream.on('data', (chunk) => {
      out.push(chunk);
      size += chunk.length;
      if (size > LIMIT) finish();
    });
    stream.on('error', (error) => {
      // "unexpected end" only means we hung up early.
      if (error.code !== 'Z_BUF_ERROR') failed = true;
      finish();
    });
    stream.on('end', finish);
    stream.write(body, () => {
      if (kind === 'br') stream.flush(Z.BROTLI_OPERATION_FLUSH, finish);
      else stream.flush(Z.Z_SYNC_FLUSH, finish);
    });
  });
}

const startsWith = (body, text) => body.subarray(0, text.length).equals(Buffer.from(text, 'latin1'));

/** Identify a file by its first bytes. Returns null when they say nothing. */
export function sniff(body) {
  if (!body?.length) return 'empty';
  if (startsWith(body, '\0asm')) return 'wasm';
  if (startsWith(body, 'GDPC')) return 'pck';
  if (startsWith(body, 'UnityWebData')) return 'unity-data';
  if (body[0] === 0x1f && body[1] === 0x8b) return 'gzip';
  if (startsWith(body, 'version https://git-lfs')) return 'lfs-pointer';
  const head = body.subarray(0, 512).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (/^(<!--[\s\S]*?-->\s*)?(<!doctype html|<html|<head|<body)/.test(head)) return 'html';
  return null;
}

const looksLikeText = (body) => {
  const head = body.subarray(0, 512);
  if (!head.length) return false;
  let odd = 0;
  for (const byte of head) if (byte < 9 || (byte > 13 && byte < 32) || byte === 127) odd++;
  return odd === 0;
};

/**
 * Brotli has no signature. Random bytes rarely decode, but they can, so a
 * result only counts when it turns into something we recognise.
 */
async function sniffBrotli(body, expected) {
  if (!body.length || looksLikeText(body)) return false;
  const plain = await inflate('br', body);
  if (!plain?.length) return false;
  const kind = sniff(plain);
  if (kind && kind !== 'empty') return true;
  if (expected === 'any') return true;
  return (expected === 'js' || expected === 'json') ? looksLikeText(plain) : false;
}

export async function compressionOf(body, expected) {
  if (sniff(body) === 'gzip') return 'gzip';
  return (await sniffBrotli(body, expected)) ? 'br' : null;
}

export const listEncodings = (header) =>
  String(header ?? '').toLowerCase().split(',').map((s) => s.trim())
    .filter((s) => s && s !== 'identity').map((s) => (s === 'x-gzip' ? 'gzip' : s));

/**
 * Undo Content-Encoding the way a browser would, then look at the result.
 *
 * ok:false means the browser fails with ERR_CONTENT_DECODING_FAILED.
 * leftover is the compression still on the file after that, if any.
 */
export async function decodeBody(body, header, expected) {
  const declared = listEncodings(header);
  let current = body;
  for (const encoding of [...declared].reverse()) {
    if (encoding === 'zstd') {
      // Node only gained zstd recently, and we never ask for it.
      return { declared, ok: true, opaque: true, plain: Buffer.alloc(0), leftover: null, actual: null };
    }
    const next = ['br', 'gzip', 'deflate'].includes(encoding) ? await inflate(encoding, current) : null;
    if (next === null) {
      return { declared, ok: current.length === 0, plain: current, leftover: null, actual: await compressionOf(body, expected) };
    }
    current = next;
  }
  const leftover = await compressionOf(current, expected);
  let inner = current;
  if (leftover) inner = (await inflate(leftover, current)) ?? current;
  return { declared, ok: true, plain: current, leftover, inner, actual: null };
}

/**
 * Does this WebAssembly module need SharedArrayBuffer? The answer is in the
 * binary itself: a threaded build imports (or declares) a memory whose limits
 * carry the "shared" flag. Returns null if the file was cut off too early.
 */
export function wasmUsesThreads(wasm) {
  if (sniff(wasm) !== 'wasm') return null;
  let at = 8;
  class Cut extends Error {}
  const byte = () => {
    if (at >= wasm.length) throw new Cut();
    return wasm[at++];
  };
  const leb = () => {
    let value = 0;
    let scale = 1;
    for (;;) {
      const b = byte();
      value += (b & 0x7f) * scale;
      if (!(b & 0x80)) return value;
      scale *= 128;
    }
  };
  const skipName = () => {
    const length = leb(); // reads and moves `at`, so it cannot be inlined below
    at += length;
  };
  const limits = () => {
    const flags = byte();
    leb();
    if (flags & 1) leb();
    return flags;
  };
  const valueType = () => {
    const type = byte();
    if (type === 0x63 || type === 0x64) leb(); // (ref null? <heap type>)
  };
  try {
    for (;;) {
      if (at === wasm.length) return null;
      const id = byte();
      const size = leb();
      const end = at + size;
      if (id === 2) {
        for (let n = leb(); n > 0; n--) {
          skipName(); // module
          skipName(); // field
          const kind = byte();
          if (kind === 0) leb();
          else if (kind === 1) { valueType(); limits(); }
          else if (kind === 2) { if (limits() & 2) return true; }
          else if (kind === 3) { valueType(); byte(); }
          else if (kind === 4) { byte(); leb(); }
          else return null;
        }
      } else if (id === 5) {
        for (let n = leb(); n > 0; n--) if (limits() & 2) return true;
        return false;
      } else if (id === 10 || id === 11) {
        return false; // code and data come after memory, so there is none left to find
      }
      at = end;
    }
  } catch (error) {
    if (error instanceof Cut) return null;
    throw error;
  }
}
