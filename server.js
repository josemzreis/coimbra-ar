// Ar de Coimbra — servidor local (Node 22.5+, sem dependências externas)
// Arranque: npm start  ou  npm run demo   (ver README.md e .env.example)
// Na Vercel não é usado: a API corre em api/index.js e os ficheiros de public/ são servidos pela CDN.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
// --demo: dados simulados, palavra-passe "teste" e base de dados à parte (funciona em Windows, macOS e Linux)
if (process.argv.includes('--demo')) {
  process.env.MOCK_DATA ??= '1';
  process.env.ADMIN_PASSWORD ??= 'teste';
  process.env.DATA_DIR ??= path.join(__dirname, 'data-demo');
  delete process.env.TURSO_DATABASE_URL;
}
const { handler, scheduler, C } = require('./lib/app');

const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return handler(req, res);
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { p = '/'; }
  if (p === '/') p = '/index.html';
  if (p === '/admin') p = '/admin.html';
  const f = path.normalize(path.join(PUB, p));
  if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': p.startsWith('/vendor/') ? 'public, max-age=604800' : 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(f).pipe(res);
}).listen(C.port, () => console.log(`Ar de Coimbra em http://localhost:${C.port}  (admin: /admin)${C.mock ? '  [dados simulados]' : ''}`));

// alertas: localmente verifica a cada 5 minutos (na Vercel é o Vercel Cron que chama /api/cron)
const tick = () => scheduler().catch((e) => console.error('scheduler', e));
setInterval(tick, 5 * 60e3);
setTimeout(tick, 10e3);
