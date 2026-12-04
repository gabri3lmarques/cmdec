import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getRadarSnapshot, listRadarHistory, resolveRadarFile, startRadarIngestion } from './radar-ingest.mjs';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.join(projectRoot, 'node_modules', 'h5wasm', 'dist');
const buildRoot = path.join(projectRoot, 'dist');
const builtIndexPath = path.join(buildRoot, 'index.html');
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.h5': 'application/x-hdf5',
  '.hdf5': 'application/x-hdf5',
  '.vol': 'application/octet-stream',
  '.wasm': 'application/wasm'
};

function sendFile(response, filePath) {
  return readFile(filePath).then(data => {
    response.writeHead(200, {
      'Content-Type': contentTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache'
    });
    response.end(data);
  }).catch(() => {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  });
}

async function sendAppIndex(response) {
  try {
    await access(builtIndexPath);
    return sendFile(response, builtIndexPath);
  } catch {
    response.writeHead(503, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end('Frontend ainda não compilado. Configure npm run build como comando de build no deploy e publique novamente.');
  }
}

function sendBuiltAsset(response, pathname) {
  let relativePath;
  try { relativePath = decodeURIComponent(pathname.slice(1)); }
  catch { response.writeHead(400); response.end('Invalid asset path'); return; }
  const resolvedPath = path.resolve(buildRoot, relativePath);
  if (!resolvedPath.startsWith(buildRoot + path.sep)) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Forbidden');
    return;
  }
  void sendFile(response, resolvedPath);
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(JSON.stringify(payload));
}

const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const pathname = url.pathname;

  if ((request.method === 'GET' || request.method === 'HEAD') && pathname.startsWith('/assets/')) {
    return void sendBuiltAsset(response, pathname);
  }

  if (pathname === '/api/radars' && request.method === 'GET') {
    void getRadarSnapshot().then(snapshot => {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end(JSON.stringify(snapshot));
    }).catch(error => {
      response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: error.message }));
    });
    return;
  }

  if (pathname === '/api/radars/history' && request.method === 'GET') {
    const source = url.searchParams.get('source');
    const date = url.searchParams.get('date');
    void listRadarHistory(source, date).then(files => sendJson(response, 200, { files }))
      .catch(error => sendJson(response, 400, { error: error.message }));
    return;
  }

  const fileMatch = pathname.match(/^\/api\/radars\/file\/([^/]+)\/([^/]+)$/);
  if (fileMatch && request.method === 'GET') {
    let source;
    let filename;
    try { source = decodeURIComponent(fileMatch[1]); filename = decodeURIComponent(fileMatch[2]); }
    catch { response.writeHead(400); response.end('Invalid file path'); return; }
    void resolveRadarFile(source, filename, url.searchParams.get('date')).then(filePath => {
      if (!filePath) { response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Radar file not found'); return; }
      response.writeHead(200, {
        'Content-Type': contentTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(path.basename(filePath))}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      const stream = createReadStream(filePath);
      stream.on('error', () => { if (!response.headersSent) response.writeHead(500); response.destroy(); });
      stream.pipe(response);
    }).catch(error => {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(error.message);
    });
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end();
    return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    return void sendAppIndex(response);
  }

  if (pathname.startsWith('/assets/')) {
    return void sendBuiltAsset(response, pathname);
  }

  const prefix = '/node_modules/h5wasm/dist/';
  if (!pathname.startsWith(prefix)) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }

  let relativePath;
  try { relativePath = decodeURIComponent(pathname.slice(prefix.length)); }
  catch { response.writeHead(400); response.end('Invalid path'); return; }
  const resolvedPath = path.resolve(packageRoot, relativePath);
  if (!resolvedPath.startsWith(packageRoot + path.sep)) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Forbidden');
    return;
  }
  void sendFile(response, resolvedPath);
});

const port = Number(process.env.PORT) || 3000;
let stopIngestion = null;

server.listen(port, '0.0.0.0', () => {
  console.log(`Visualizador disponível na porta ${port}`);
  stopIngestion = startRadarIngestion();
  console.log('Coleta automática do radar de Porto Alegre (GCS) iniciada; consulte /api/radars.');
  console.log('Encerre com Ctrl+C.');
});

server.on('close', () => stopIngestion?.());
