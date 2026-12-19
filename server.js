// Tiny local web server: no dependencies, only reachable from this computer.
const http = require('http'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process');
const root = __dirname, port = Number(process.env.PORT) || 4180;
const url = `http://localhost:${port}/`;
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.ttf': 'font/ttf',
};
const openBrowser = () => {
  if (!process.argv.includes('--open')) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
};
http.createServer((req, res) => {
  // Books are stored per address, so always settle on one address.
  if (/^127\.0\.0\.1/.test(req.headers.host || '')) { res.writeHead(302, { Location: url }); return res.end(); }
  let file;
  try { file = path.join(root, decodeURIComponent(new URL(req.url, url).pathname)); } catch { res.writeHead(400); return res.end(); }
  if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  if (file === root || file === root + path.sep) file = path.join(root, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
}).on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log('Reader is already running.'); openBrowser(); } else throw e;
}).listen(port, 'localhost', () => {
  console.log(`Reader is running at ${url}\nKeep this window open while you read. Close it to stop.`);
  openBrowser();
});
