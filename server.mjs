import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getRadarSnapshot, resolveRadarFile, startRadarIngestion } from './radar-ingest.mjs';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.join(projectRoot, 'node_modules', 'h5wasm', 'dist');
const pageRoutes = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/wiki', 'wiki.html'],
  ['/wiki.html', 'wiki.html']
]);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.vol': 'application/octet-stream',
  '.h5': 'application/x-hdf5',
  '.hdf5': 'application/x-hdf5',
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

const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const pathname = url.pathname;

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

  const fileMatch = pathname.match(/^\/api\/radars\/file\/([^/]+)\/([^/]+)$/);
  if (fileMatch && request.method === 'GET') {
    let source;
    let filename;
    try { source = decodeURIComponent(fileMatch[1]); filename = decodeURIComponent(fileMatch[2]); }
    catch { response.writeHead(400); response.end('Invalid file path'); return; }
    void resolveRadarFile(source, filename).then(filePath => {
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

  if (pageRoutes.has(pathname)) {
    return void sendFile(response, path.join(projectRoot, pageRoutes.get(pathname)));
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
  console.log('Coleta automática de Chapecó (FTP) e POA (GCS) iniciada; consulte /api/radars.');
  console.log('Encerre com Ctrl+C.');
});

server.on('close', () => stopIngestion?.());
