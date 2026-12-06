#!/usr/bin/env node
/**
 * @file scripts/verify-browser.js
 * @description Serves public/ on an ephemeral port and runs headless Chromium to capture screenshots
 * of the web portal, desktop OS, and desert golfing standalone PWA.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const CHROMIUM_BIN = '/run/current-system/sw/bin/chromium';
const ARTIFACT_DIR = process.env.VERIFY_OUT_DIR
  ? path.resolve(process.env.VERIFY_OUT_DIR)
  : path.resolve(__dirname, '..', '.verify-screenshots');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function resolvePublicFile(reqUrl) {
  let rawPath = reqUrl.split('?')[0];
  try {
    rawPath = decodeURIComponent(rawPath);
  } catch (e) {
    return null;
  }

  if (rawPath.endsWith('/')) {
    rawPath += 'index.html';
  }

  const relativePath = rawPath.replace(/^\/+/, '');
  let candidate = path.resolve(PUBLIC_DIR, relativePath);

  if (!candidate.startsWith(PUBLIC_DIR + path.sep) && candidate !== PUBLIC_DIR) {
    return null;
  }

  if (!fs.existsSync(candidate) && fs.existsSync(candidate + '.html')) {
    candidate += '.html';
  } else if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, 'index.html');
  }

  if (!candidate.startsWith(PUBLIC_DIR + path.sep)) {
    return null;
  }

  return candidate;
}

const server = http.createServer((req, res) => {
  const filePath = resolvePublicFile(req.url || '/');
  if (!filePath) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
});

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  console.log(`[Browser Verify] Local server running on port ${port}`);
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

  const targets = [
    { name: 'portal', url: `http://127.0.0.1:${port}/`, file: 'verify_portal.png', size: '1280,1024' },
    { name: 'desktop', url: `http://127.0.0.1:${port}/desktop/`, file: 'verify_desktop.png', size: '1280,1024' },
    { name: 'golf_standalone', url: `http://127.0.0.1:${port}/golf/`, file: 'verify_golf_pwa.png', size: '960,540' }
  ];

  try {
    for (const t of targets) {
      const outPath = path.join(ARTIFACT_DIR, t.file);
      console.log(`[Browser Verify] Capturing ${t.name} from ${t.url} ...`);
      execFileSync(CHROMIUM_BIN, [
        '--headless',
        '--disable-gpu',
        `--screenshot=${outPath}`,
        `--window-size=${t.size}`,
        t.url
      ], { stdio: 'inherit' });
      console.log(`[Browser Verify] Saved screenshot to ${outPath}`);
    }
    console.log('[Browser Verify] All browser screenshots captured successfully!');
  } catch (err) {
    console.error('[Browser Verify] Chromium error:', err);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
