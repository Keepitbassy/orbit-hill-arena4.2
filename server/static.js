// Orbit Hill - servidor de archivos estaticos (sin dependencias externas).
// Solo sirve dentro de public/ y shared/, con proteccion contra path traversal.

import { createReadStream, realpathSync, statSync } from 'node:fs';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.musicxml': 'application/vnd.recordare.musicxml+xml',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const ARENA_ENTRIES = new Set(['index.html', 'style.css', 'assets', 'js']);

export function createStaticHandler({ publicDir, sharedDir, study = true }) {
  const roots = [
    { prefix: '/shared/', dir: realpathSync(sharedDir) },
    { prefix: '/', dir: realpathSync(publicDir) },
  ];

  return function handleStatic(req, res) {
    let pathname;
    try {
      const url = new URL(req.url, 'http://localhost');
      pathname = decodeURIComponent(url.pathname);
      if (pathname.includes('\0')) throw new Error('Invalid path');
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('400 Ruta inválida');
      return true;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';

    const root = roots.find((r) => r.prefix === '/' || pathname.startsWith(r.prefix));
    const requested = root.prefix === '/' ? pathname.slice(1) : pathname.slice(root.prefix.length);
    const full = resolve(join(root.dir, normalize(requested)));

    // Barandilla: nunca salir del directorio permitido.
    if (full !== root.dir && !full.startsWith(root.dir + sep)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('403 Prohibido');
      return true;
    }

    let file;
    let stat;
    try {
      file = realpathSync(full);
      if (!file.startsWith(root.dir + sep)) return false;
      if (!study && root.prefix === '/' && !ARENA_ENTRIES.has(relative(root.dir, file).split(sep, 1)[0])) return false;
      stat = statSync(file);
    } catch {
      return false;
    }
    if (stat.isDirectory()) return false;

    const type = MIME[extname(full).toLowerCase()] ?? 'application/octet-stream';
    // Rangos (206): los navegadores los piden para adelantar o atrasar audio.
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : stat.size - 1;
      start = Math.max(0, start);
      end = Math.min(stat.size - 1, end);
      if (start > end) {
        res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
        res.end();
        return true;
      }
      res.writeHead(206, {
        'content-type': type,
        'content-length': end - start + 1,
        'content-range': `bytes ${start}-${end}/${stat.size}`,
        'accept-ranges': 'bytes',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
      return true;
    }
    res.writeHead(200, {
      'content-type': type,
      'content-length': stat.size,
      'accept-ranges': 'bytes',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).on('error', () => res.destroy()).pipe(res);
    return true;
  };
}
