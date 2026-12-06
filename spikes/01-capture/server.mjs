// Spike 1 server: serves the capture page and saves recordings/report into ./recordings.
// No dependencies. Run in WSL:  node server.mjs   then open http://localhost:5174 in Chrome.
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, 'public');
const out = join(here, 'recordings');
const PORT = Number(process.env.PORT || 5174);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

await mkdir(out, { recursive: true });

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'POST' && url.pathname === '/save') {
        const name = url.searchParams.get('name') || '';
        if (!/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(name) || name.includes('..')) {
          res.writeHead(400).end('bad name');
          return;
        }
        const chunks = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          if (size > 200 * 1024 * 1024) { res.writeHead(413).end('too big'); return; }
          chunks.push(c);
        }
        await writeFile(join(out, name), Buffer.concat(chunks));
        console.log(`saved recordings/${name} (${(size / 1024).toFixed(0)} KB)`);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, name }));
        return;
      }
      if (req.method !== 'GET') { res.writeHead(405).end(); return; }
      const path = url.pathname === '/' ? '/index.html' : url.pathname;
      if (path.includes('..')) { res.writeHead(400).end(); return; }
      const body = await readFile(join(pub, path));
      res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500).end(String(err.code || err.message));
    }
  })
  .listen(PORT, 'localhost', () => console.log(`Spike 1 capture page: http://localhost:${PORT}  (saving to ${out})`));
