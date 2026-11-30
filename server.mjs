import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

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
  '.wasm': 'application/wasm'
};

function sendFile(response, filePath) {
  return readFile(filePath).then(data => {
    response.writeHead(200, {
      'Content-Type': contentTypes[path.extname(filePath)] || 'application/octet-stream',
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
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pageRoutes.has(pathname)) {
    return void sendFile(response, path.join(projectRoot, pageRoutes.get(pathname)));
  }

  const prefix = '/node_modules/h5wasm/dist/';
  if (!pathname.startsWith(prefix)) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }

  const relativePath = decodeURIComponent(pathname.slice(prefix.length));
  const resolvedPath = path.resolve(packageRoot, relativePath);
  if (!resolvedPath.startsWith(packageRoot + path.sep)) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Forbidden');
    return;
  }
  void sendFile(response, resolvedPath);
});

const port = Number(process.env.PORT) || 3000;

server.listen(port, '0.0.0.0', () => {
  console.log(`Visualizador disponível na porta ${port}`);
  console.log('Encerre com Ctrl+C.');
});
