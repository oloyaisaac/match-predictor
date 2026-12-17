'use strict';
// Dependency-free development server, not a production HTTP server.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const handlers = {
  '/api/predictions': require('../api/predictions.js'),
  '/api/ai-analysis': require('../api/ai-analysis.js'),
  '/api/football-charts': require('../api/football-charts.js'),
  '/api/footystats': require('../api/footystats.js')
};
function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const handler = handlers[url.pathname];
    if (handler) {
      let body = '';
      for await (const part of req) {
        body += part;
        if (Buffer.byteLength(body) > 1024 * 1024) { res.writeHead(413); res.end(); return; }
      }
      req.body = body || undefined;
      req.query = Object.fromEntries(url.searchParams);
      res.status = code => { res.statusCode = code; return res; };
      res.json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); return res; };
      try { await handler(req, res); } catch (err) { console.error(err); if (!res.headersSent) res.writeHead(500); res.end(); }
      return;
    }
    // Only ship top-level web assets, not repository files or server code.
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!/^[a-z0-9-]+\.(html|js)$/i.test(name)) { res.writeHead(404); res.end(); return; }
    const file = path.join(root, name);
    try {
      const data = await fs.promises.readFile(file);
      res.writeHead(200, { 'Content-Type': name.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
}
if (require.main === module) createServer().listen(Number(process.env.PORT) || 3000, '0.0.0.0', () => console.log('Development server listening on port ' + (process.env.PORT || 3000)));
module.exports = { createServer };
