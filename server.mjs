import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  checkLoginRateLimit,
  clearLoginAttempts,
  clearSessionCookie,
  hasValidSession,
  isAuthConfigured,
  loginRateLimitSeconds,
  requiresHttps,
  setSessionCookie,
  verifyLogin
} from './auth.mjs';
import { getRadarSnapshot, listRadarHistory, resolveRadarFile, startRadarIngestion } from './radar-ingest.mjs';
import { KmlAreaError, createKmlArea, deleteKmlArea, listKmlAreas, updateKmlArea } from './kml-areas.mjs';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.join(projectRoot, 'node_modules', 'h5wasm', 'dist');
const buildRoot = path.join(projectRoot, 'dist');
const builtIndexPath = path.join(buildRoot, 'index.html');
const pageRoutes = new Map([
  ['/wiki', 'wiki.html'],
  ['/wiki.html', 'wiki.html']
]);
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

function readJsonBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    return Promise.reject(new KmlAreaError(415, 'Envie os dados da área como application/json.'));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    request.on('data', chunk => {
      size += chunk.length;
      if (size > 1_500_000) { tooLarge = true; chunks.length = 0; return; }
      if (!tooLarge) chunks.push(chunk);
    });
    request.on('end', () => {
      if (tooLarge) return reject(new KmlAreaError(413, 'Os dados da área excedem o limite de tamanho.'));
      if (!size) return reject(new KmlAreaError(400, 'O corpo JSON está vazio.'));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new KmlAreaError(400, 'O corpo da requisição contém JSON inválido.')); }
    });
    request.on('error', reject);
  });
}

function sendKmlAreaError(response, error) {
  const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
  if (statusCode >= 500) console.error(`Falha na API de áreas KML: ${error.message}`);
  let publicMessage = error.message;
  if (statusCode >= 500) {
    if (/^Configure as variáveis:/i.test(error.message)) {
      publicMessage = 'Configure DB_HOST, DB_NAME, DB_USER e DB_PASSWORD no arquivo .env.';
    } else if (['ER_TABLEACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_SPECIFIC_ACCESS_DENIED_ERROR'].includes(error.code)
      || /CREATE command denied/i.test(error.message)) {
      publicMessage = 'O usuário MariaDB não tem permissão para criar ou acessar a tabela radar_kml_areas.';
    } else if (['ER_ACCESS_DENIED_ERROR', 'ER_ACCESS_DENIED_NO_PASSWORD_ERROR', 'ER_HOST_NOT_PRIVILEGED'].includes(error.code)) {
      publicMessage = 'O MariaDB recusou o usuário, a senha ou o host de origem.';
    } else if (error.code === 'ER_BAD_DB_ERROR') {
      publicMessage = 'O banco informado não existe ou o usuário não tem acesso a ele.';
    } else if (['ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET'].includes(error.code)) {
      publicMessage = `Não foi possível alcançar o MariaDB (${error.code}).`;
    } else {
      publicMessage = 'Erro no banco de dados. Consulte o terminal onde o servidor Node.js está rodando para ver o detalhe.';
    }
  }
  sendJson(response, statusCode, {
    error: publicMessage
  });
}

const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const pathname = url.pathname;

  if (pathname === '/api/auth/session' && request.method === 'GET') {
    sendJson(response, 200, { configured: isAuthConfigured(), authenticated: hasValidSession(request) });
    return;
  }

  if (pathname === '/api/auth/login' && request.method === 'POST') {
    if (!isAuthConfigured()) {
      sendJson(response, 503, { error: 'Login não configurado. Defina AUTH_USERNAME e AUTH_PASSWORD no ambiente do servidor.' });
      return;
    }
    if (requiresHttps(request)) {
      sendJson(response, 400, { error: 'O login de produção requer uma conexão HTTPS.' });
      return;
    }
    if (!checkLoginRateLimit(request)) {
      response.setHeader('Retry-After', String(loginRateLimitSeconds()));
      sendJson(response, 429, { error: 'Muitas tentativas. Aguarde 15 minutos e tente novamente.' });
      return;
    }
    void readJsonBody(request).then(credentials => {
      if (typeof credentials?.username !== 'string' || typeof credentials?.password !== 'string'
        || !verifyLogin(credentials.username, credentials.password)) {
        sendJson(response, 401, { error: 'Usuário ou senha incorretos.' });
        return;
      }
      clearLoginAttempts(request);
      setSessionCookie(response, request);
      sendJson(response, 200, { authenticated: true });
    }).catch(error => sendJson(response, error.statusCode || 400, { error: error.message }));
    return;
  }

  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    clearSessionCookie(response, request);
    sendJson(response, 200, { authenticated: false });
    return;
  }

  if ((pathname === '/login' || pathname === '/login.html') && (request.method === 'GET' || request.method === 'HEAD')) {
    if (hasValidSession(request)) {
      response.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
      response.end();
      return;
    }
    return void sendAppIndex(response);
  }

  if ((request.method === 'GET' || request.method === 'HEAD') && pathname.startsWith('/assets/')) {
    return void sendBuiltAsset(response, pathname);
  }

  if (!hasValidSession(request)) {
    if (pathname.startsWith('/api/')) {
      sendJson(response, 401, { error: 'Sessão expirada. Entre novamente.' });
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      response.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' });
      response.end();
    } else {
      sendJson(response, 401, { error: 'Entre para acessar a plataforma.' });
    }
    return;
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

  if (pathname === '/api/areas' && request.method === 'GET') {
    void listKmlAreas().then(areas => sendJson(response, 200, { areas }))
      .catch(error => sendKmlAreaError(response, error));
    return;
  }

  if (pathname === '/api/areas' && request.method === 'POST') {
    void readJsonBody(request).then(createKmlArea)
      .then(area => sendJson(response, 201, { area }))
      .catch(error => sendKmlAreaError(response, error));
    return;
  }

  const kmlAreaMatch = pathname.match(/^\/api\/areas\/(\d+)$/);
  if (kmlAreaMatch && request.method === 'PUT') {
    const id = kmlAreaMatch[1];
    void readJsonBody(request).then(input => updateKmlArea(id, input))
      .then(area => sendJson(response, 200, { area }))
      .catch(error => sendKmlAreaError(response, error));
    return;
  }

  if (kmlAreaMatch && request.method === 'DELETE') {
    const id = kmlAreaMatch[1];
    void deleteKmlArea(id).then(() => sendJson(response, 200, { deleted: true }))
      .catch(error => sendKmlAreaError(response, error));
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

  if (pageRoutes.has(pathname)) {
    return void sendFile(response, path.join(projectRoot, pageRoutes.get(pathname)));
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
  console.log('Coleta automática de Chapecó (FTP) e POA (GCS) iniciada; consulte /api/radars.');
  console.log('Encerre com Ctrl+C.');
});

server.on('close', () => stopIngestion?.());
