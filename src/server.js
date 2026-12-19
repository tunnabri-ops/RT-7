'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { validateScene, render, encodePNG, describeScene, DEMOS } = require('./core');

const INDEX = path.join(__dirname, '..', 'public', 'index.html');
const MAX_BODY = 256 * 1024;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/') {
      fs.readFile(INDEX, (err, data) => {
        if (err) { sendJson(res, 500, { error: 'studio page missing' }); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/demos') {
      sendJson(res, 200, { demos: DEMOS });
      return;
    }
    if (req.method === 'POST' && (url.pathname === '/api/render' || url.pathname === '/api/validate')) {
      let size = 0;
      const chunks = [];
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) req.destroy();
        else chunks.push(chunk);
      });
      req.on('end', () => {
        let payload;
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          sendJson(res, 400, { error: 'request body must be JSON' });
          return;
        }
        const scene = payload.scene;
        const check = validateScene(scene);
        if (url.pathname === '/api/validate') {
          sendJson(res, check.ok ? 200 : 422, { ...check, describe: check.ok ? describeScene(scene) : null });
          return;
        }
        if (!check.ok) {
          sendJson(res, 422, { error: 'invalid scene', errors: check.errors });
          return;
        }
        const width = Math.min(1280, Math.max(64, Math.floor(payload.width || 720)));
        const height = Math.min(900, Math.max(64, Math.floor(payload.height || 450)));
        const started = Date.now();
        const image = render(scene, { width, height, depth: payload.depth });
        sendJson(res, 200, {
          png: `data:image/png;base64,${encodePNG(image).toString('base64')}`,
          width: image.width,
          height: image.height,
          rays: image.stats.rays,
          ms: Date.now() - started,
        });
      });
      return;
    }
    sendJson(res, 404, { error: 'not found' });
  });
}

function start(port = 4177) {
  const server = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`RT-7 studio at http://127.0.0.1:${port} (Ctrl+C to stop)`);
  });
  return server;
}

module.exports = { createServer, start };
