#!/usr/bin/env node
// Local static server for the kit.   node tools/serve.mjs [port]   (default 8790)
//
// Open http://127.0.0.1:8790/sim/ . The simulator loads your plugin from a *different*
// origin, http://localhost:8790, the way a room loads it from the plugin host. That keeps
// the browser's cross-origin rules in force, so code that reaches into the parent page fails
// here, not after review. Folders named in PLUGIN_DIRS (default: plugin) are served with the
// headers a packed bundle gets in production.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8790);
const SIM_ORIGIN = `http://127.0.0.1:${PORT}`;
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const PLUGIN_DIRS = (process.env.PLUGIN_DIRS ?? 'plugin').split(',').map(s => s.trim().replace(/^\/+|\/+$/g, '')).filter(Boolean);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.mjs': 'application/javascript',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.m4a': 'audio/mp4', '.webm': 'video/webm', '.mp4': 'video/mp4', '.wasm': 'application/wasm', '.txt': 'text/plain' };

// The production bundle policy, except that the allowed parent is the local simulator and no
// inline script hash is added (the kit allows no inline script).
const BUNDLE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
    "connect-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; " +
    `frame-ancestors ${SIM_ORIGIN}; base-uri 'none'; form-action 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(), camera=(), geolocation=(), payment=()',
};

const handler = async (req, res) => {
  // A Host check stops other web pages from reading this folder through DNS rebinding.
  if (!ALLOWED_HOSTS.has(req.headers.host ?? '')) { res.writeHead(421).end(); return; }
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.split('/').some(part => part.startsWith('.'))) { res.writeHead(404).end(); return; }
    let file = normalize(join(ROOT, path));
    if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; }
    if ((await stat(file)).isDirectory()) {
      if (!path.endsWith('/')) { res.writeHead(301, { Location: path + '/' }).end(); return; }
      file = join(file, 'index.html');
    }
    const body = await readFile(file);
    const headers = { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' };
    if (PLUGIN_DIRS.some(dir => path.startsWith(`/${dir}/`))) Object.assign(headers, BUNDLE_HEADERS);
    res.writeHead(200, headers).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
  }
};

// Loopback only, on both address families: browsers may resolve `localhost` to either.
createServer(handler).listen(PORT, '::1').on('error', () => {});
createServer(handler).listen(PORT, '127.0.0.1', () => {
  console.log(`KhuiRai plugin kit: open ${SIM_ORIGIN}/sim/   (plugins load from http://localhost:${PORT}; bundle policy on: ${PLUGIN_DIRS.join(', ')})`);
});
