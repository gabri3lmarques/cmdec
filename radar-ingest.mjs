import { createSign } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import './env.mjs';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = path.resolve(projectRoot, process.env.RADAR_DATA_DIR || path.join(projectRoot, 'data', 'radars'));
const ftpServer = process.env.FTP_SERVER || '200.19.216.131';
const ftpPort = Number(process.env.FTP_PORT) || 21;
const ftpPath = process.env.FTP_PATH || '/CHP/VOL/';
const ftpUser = process.env.FTP_USER || 'defesars';
const ftpPassword = process.env.FTP_PASS || process.env.FTP_PASSWORD || '';
const gcsBucket = process.env.GCS_BUCKET || 'radar-rs-meteopress';
const poaPrefix = process.env.POA_ODIM_PREFIX || 'radar/palegre/odim/';
const pollMs = Math.max(10, Number(process.env.RADAR_POLL_SECONDS) || 30) * 1000;
const keepFiles = Math.max(1, Number(process.env.RADAR_KEEP_FILES) || 10);
const sourceDirs = { chapeco: path.join(dataRoot, 'chapeco'), poa: path.join(dataRoot, 'poa') };
// Rainbow products with a WebGL color scale implemented in the browser.
const chapecoProducts = ['dbz', 'dbuz', 'kdp', 'phidp', 'uphidp', 'rhohv', 'v', 'w', 'zdr'];
const chapecoProduct = name => chapecoProducts.find(product => name.toLowerCase().endsWith(`${product}.vol`)) || null;
const isSupportedChapecoFile = name => Boolean(chapecoProduct(name));
const googleClientEmail = process.env.GOOGLE_CLIENT_EMAIL || '';
const googlePrivateKey = process.env.GOOGLE_PRIVATE_KEY || '';
const status = {
  chapeco: { enabled: Boolean(ftpPassword), lastChecked: null, lastSuccess: null, latestRemote: null, error: ftpPassword ? null : 'Configure FTP_PASS para acessar o radar de Chapecó.' },
  poa: { enabled: Boolean(process.env.GOOGLE_CREDENTIALS_JSON || process.env.GOOGLE_CREDENTIALS_JSON_B64 || process.env.GOOGLE_APPLICATION_CREDENTIALS || (googleClientEmail && googlePrivateKey)), lastChecked: null, lastSuccess: null, latestRemote: null, error: null }
};
if (!status.poa.enabled) {
  status.poa.error = googleClientEmail || googlePrivateKey
    ? 'Configure GOOGLE_CLIENT_EMAIL e GOOGLE_PRIVATE_KEY juntos.'
    : 'Configure GOOGLE_CREDENTIALS_JSON_B64 ou GOOGLE_CLIENT_EMAIL e GOOGLE_PRIVATE_KEY.';
}

let stopped = false;
let tokenCache = null;
const historyCatalogs = new Map();
const HISTORY_CATALOG_TTL_MS = 5 * 60_000;

function safeName(name) {
  const base = path.basename(name);
  if (!base || base === '.' || base === '..' || /[\\/\0]/.test(base)) throw new Error('Nome de arquivo inválido recebido da fonte.');
  return base;
}

function brazilToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function brazilDayRange(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) throw new Error('Data inv\u00e1lida para o hist\u00f3rico.');
  const selectedDay = Date.parse(`${day}T00:00:00Z`);
  const today = Date.parse(`${brazilToday()}T00:00:00Z`);
  const age = Math.round((today - selectedDay) / 86_400_000);
  if (!Number.isFinite(selectedDay) || age < 0 || age > 6) throw new Error('O hist\u00f3rico est\u00e1 dispon\u00edvel para os \u00faltimos sete dias.');
  const start = new Date(`${day}T00:00:00-03:00`);
  if (start.toISOString().slice(0, 10) !== day) throw new Error('Data inv\u00e1lida para o hist\u00f3rico.');
  const end = new Date(start.getTime() + 86_400_000);
  const utcDays = [...new Set([start.toISOString().slice(0, 10), new Date(end.getTime() - 1).toISOString().slice(0, 10)])];
  return { start: start.getTime(), end: end.getTime(), utcDays };
}

async function storedFiles(source) {
  await mkdir(sourceDirs[source], { recursive: true });
  const entries = await readdir(sourceDirs[source], { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const supportedFile = source === 'chapeco'
      ? isSupportedChapecoFile(entry.name)
      : /\.(h5|hdf5)$/i.test(entry.name);
    if (!entry.isFile() || !supportedFile) continue;
    const info = await stat(path.join(sourceDirs[source], entry.name));
    files.push({ name: entry.name, modifiedAt: info.mtime.toISOString(), size: info.size, source });
  }
  return files.sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt));
}

export async function getRadarSnapshot() {
  const [chapeco, poa] = await Promise.all([storedFiles('chapeco'), storedFiles('poa')]);
  const files = [...chapeco, ...poa].sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt));
  return { status, files };
}

export async function resolveRadarFile(source, filename, historyDay = null) {
  if (!Object.hasOwn(sourceDirs, source)) return null;
  let name;
  try { name = safeName(filename); } catch { return null; }
  const validExtension = source === 'chapeco' ? isSupportedChapecoFile(name) : /\.(h5|hdf5)$/i.test(name);
  if (!validExtension) return null;
  if (historyDay) return resolveHistoricalRadarFile(source, historyDay, name);
  const candidate = path.resolve(sourceDirs[source], name);
  if (!candidate.startsWith(sourceDirs[source] + path.sep)) return null;
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return null;
    return candidate;
  } catch {
    return null;
  }
}

async function cleanOldFiles(source, suffix) {
  const files = (await storedFiles(source)).filter(file => file.name.toLowerCase().endsWith(suffix.toLowerCase()));
  if (source === 'chapeco') {
    const groups = new Map();
    for (const file of files) {
      const product = chapecoProduct(file.name);
      if (!groups.has(product)) groups.set(product, []);
      groups.get(product).push(file);
    }
    await Promise.all([...groups.values()].flatMap(group => group.slice(keepFiles).map(file => rm(path.join(sourceDirs[source], file.name), { force: true }))));
    return;
  }
  await Promise.all(files.slice(keepFiles).map(file => rm(path.join(sourceDirs[source], file.name), { force: true })));
}

class FtpClient {
  constructor(socket) {
    this.socket = socket;
    this.buffer = '';
    this.lines = [];
    this.replies = [];
    this.waiters = [];
    this.multilineCode = null;
    socket.on('data', chunk => this.onData(chunk));
    socket.on('error', error => this.fail(error));
    socket.on('close', () => this.fail(new Error('Conexão FTP encerrada.')));
    socket.setTimeout(45_000, () => socket.destroy(new Error('Tempo limite da conexão FTP.')));
  }
  onData(chunk) {
    this.buffer += chunk.toString('utf8');
    let end;
    while ((end = this.buffer.indexOf('\r\n')) >= 0) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      if (this.lines.length === 0) {
        const match = line.match(/^(\d{3})([- ])(.*)$/);
        if (!match) continue;
        if (match[2] === '-') { this.multilineCode = match[1]; this.lines.push(line); continue; }
        this.deliver({ code: Number(match[1]), lines: [line] });
      } else {
        this.lines.push(line);
        if (this.multilineCode && line.startsWith(`${this.multilineCode} `)) {
          this.deliver({ code: Number(this.multilineCode), lines: this.lines });
          this.multilineCode = null;
          this.lines = [];
        }
      }
    }
  }
  deliver(reply) {
    const waiter = this.waiters.shift();
    if (waiter) waiter.resolve(reply); else this.replies.push(reply);
  }
  fail(error) { for (const waiter of this.waiters.splice(0)) waiter.reject(error); }
  readReply() {
    if (this.replies.length) return Promise.resolve(this.replies.shift());
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }
  async command(command, expected) {
    if (/[\r\n]/.test(command)) throw new Error('Comando FTP inválido.');
    this.socket.write(`${command}\r\n`);
    const reply = await this.readReply();
    if (expected && !expected(reply.code)) throw new Error(`FTP ${reply.code}: ${reply.lines.at(-1) || 'resposta inesperada'}`);
    return reply;
  }
  async passiveSocket() {
    const reply = await this.command('PASV', code => code === 227);
    const match = reply.lines.join(' ').match(/\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)/);
    if (!match) throw new Error('Resposta PASV do FTP inválida.');
    const port = Number(match[5]) * 256 + Number(match[6]);
    if (!port) throw new Error('Porta passiva FTP inválida.');
    const dataSocket = net.createConnection({ host: ftpServer, port });
    dataSocket.setTimeout(120_000, () => dataSocket.destroy(new Error('Tempo limite da transferência FTP.')));
    await new Promise((resolve, reject) => { dataSocket.once('connect', resolve); dataSocket.once('error', reject); });
    return dataSocket;
  }
  async transfer(command) {
    const dataSocket = await this.passiveSocket();
    const chunks = [];
    dataSocket.on('data', chunk => chunks.push(chunk));
    const ended = new Promise((resolve, reject) => { dataSocket.once('end', resolve); dataSocket.once('error', reject); });
    this.socket.write(`${command}\r\n`);
    const start = await this.readReply();
    if (![125, 150].includes(start.code)) { dataSocket.destroy(); throw new Error(`FTP ${start.code}: ${start.lines.at(-1)}`); }
    await ended;
    const done = await this.readReply();
    if (done.code < 200 || done.code >= 300) throw new Error(`FTP ${done.code}: ${done.lines.at(-1)}`);
    return Buffer.concat(chunks);
  }
  async download(remoteName, target) {
    const dataSocket = await this.passiveSocket();
    this.socket.write(`RETR ${remoteName}\r\n`);
    const start = await this.readReply();
    if (![125, 150].includes(start.code)) { dataSocket.destroy(); throw new Error(`FTP ${start.code}: ${start.lines.at(-1)}`); }
    await pipeline(dataSocket, createWriteStream(target));
    const done = await this.readReply();
    if (done.code < 200 || done.code >= 300) throw new Error(`FTP ${done.code}: ${done.lines.at(-1)}`);
  }
  close() { this.socket.end('QUIT\r\n'); setTimeout(() => this.socket.destroy(), 500).unref(); }
}

async function openFtp() {
  const socket = net.createConnection({ host: ftpServer, port: ftpPort });
  const ftp = new FtpClient(socket);
  try {
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject); });
    const greeting = await ftp.readReply();
    if (greeting.code !== 220) throw new Error(`FTP ${greeting.code}: saudação inesperada.`);
    const login = await ftp.command(`USER ${ftpUser}`, code => code === 230 || code === 331);
    if (login.code === 331) await ftp.command(`PASS ${ftpPassword}`, code => code === 230);
    await ftp.command('TYPE I', code => code === 200);
    await ftp.command(`CWD ${ftpPath}`, code => code === 250);
    return ftp;
  } catch (error) { ftp.close(); throw error; }
}

async function listFtpFiles(ftp) {
  let body;
  try { body = await ftp.transfer('MLSD'); }
  catch { body = await ftp.transfer('NLST'); }
  const files = new Map();
  for (const line of body.toString('utf8').split(/\r?\n/).filter(Boolean)) {
    const separator = line.indexOf(' ');
    const factsText = separator >= 0 ? line.slice(0, separator) : '';
    const listedName = separator >= 0 ? line.slice(separator + 1).trim() : line.trim();
    const facts = Object.fromEntries(factsText.split(';').filter(Boolean).map(part => {
      const at = part.indexOf('='); return at < 0 ? [part, ''] : [part.slice(0, at).toLowerCase(), part.slice(at + 1)];
    }));
    if (['dir', 'cdir', 'pdir'].includes(String(facts.type || '').toLowerCase())) continue;
    const base = listedName.split('/').at(-1)?.trim();
    if (!base || base === '.' || base === '..' || /[\\\0]/.test(base)) continue;
    let name;
    try { name = safeName(base); } catch { continue; }
    if (!isSupportedChapecoFile(name)) continue;
    const modify = facts.modify || name.match(/(\d{14})/)?.[1] || '';
    const modifiedAt = /^\d{14}/.test(modify) ? `${modify.slice(0,4)}-${modify.slice(4,6)}-${modify.slice(6,8)}T${modify.slice(8,10)}:${modify.slice(10,12)}:${modify.slice(12,14)}Z` : null;
    files.set(name, { name, modifiedAt, size: Number.isFinite(Number(facts.size)) ? Number(facts.size) : null });
  }
  return [...files.values()];
}

function latestChapecoFiles(files, limit = keepFiles) {
  const sorted = files.sort((a, b) => {
    const aTime = Date.parse(a.modifiedAt || ''); const bTime = Date.parse(b.modifiedAt || '');
    if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) return bTime - aTime;
    return b.name.localeCompare(a.name);
  });
  const groups = new Map();
  for (const file of sorted) {
    const product = chapecoProduct(file.name);
    if (!groups.has(product)) groups.set(product, []);
    if (groups.get(product).length < limit) groups.get(product).push(file);
  }
  return [...groups.values()].flat().sort((a, b) => Date.parse(b.modifiedAt || '') - Date.parse(a.modifiedAt || ''));
}

async function saveAtomically(source, filename, writeFile, expectedSize = null, modifiedAt = null) {
  const name = safeName(filename);
  await mkdir(sourceDirs[source], { recursive: true });
  const destination = path.join(sourceDirs[source], name);
  const temporary = `${destination}.${process.pid}.part`;
  try {
    await writeFile(temporary);
    const info = await stat(temporary);
    if (!info.size || (expectedSize !== null && info.size !== expectedSize)) throw new Error(`Download incompleto (${info.size}/${expectedSize ?? 'tamanho desconhecido'} bytes).`);
    await rename(temporary, destination);
    if (modifiedAt) {
      const timestamp = Date.parse(modifiedAt);
      if (Number.isFinite(timestamp)) {
        const date = new Date(timestamp);
        await utimes(destination, date, date);
      }
    }
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function getServiceAccount() {
  const raw = process.env.GOOGLE_CREDENTIALS_JSON || (process.env.GOOGLE_CREDENTIALS_JSON_B64 ? Buffer.from(process.env.GOOGLE_CREDENTIALS_JSON_B64, 'base64').toString('utf8') : null);
  if (raw) return JSON.parse(raw);
  if (googleClientEmail && googlePrivateKey) {
    return {
      client_email: googleClientEmail,
      private_key: googlePrivateKey.replace(/\\n/g, '\n'),
      token_uri: process.env.GOOGLE_TOKEN_URI || 'https://oauth2.googleapis.com/token',
      project_id: process.env.GOOGLE_PROJECT_ID || undefined
    };
  }
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (file) {
    return JSON.parse(await readFile(path.resolve(projectRoot, file), 'utf8'));
  }
  throw new Error('Credencial GCS ausente. Configure GOOGLE_CREDENTIALS_JSON_B64 ou GOOGLE_CLIENT_EMAIL e GOOGLE_PRIVATE_KEY.');
}

function base64url(value) { return Buffer.from(value).toString('base64url'); }

async function getGcsAccessToken() {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.value;
  const account = await getServiceAccount();
  if (!account.client_email || !account.private_key) throw new Error('O arquivo de credenciais GCS não contém client_email/private_key.');
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(JSON.stringify({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/devstorage.read_only', aud: account.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const unsigned = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256'); signer.update(unsigned); signer.end();
  const assertion = `${unsigned}.${signer.sign(account.private_key, 'base64url')}`;
  const response = await fetch(account.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(30_000)
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`Autenticação GCS falhou (${response.status}): ${payload.error_description || payload.error || 'erro desconhecido'}`);
  tokenCache = { value: payload.access_token, expiresAt: Date.now() + Number(payload.expires_in || 3600) * 1000 };
  return tokenCache.value;
}

async function gcsRequest(url, options = {}) {
  const token = await getGcsAccessToken();
  const response = await fetch(url, { ...options, headers: { authorization: `Bearer ${token}`, ...options.headers }, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) {
    const details = await response.text();
    throw new Error(`GCS retornou ${response.status}: ${details.slice(0, 300)}`);
  }
  return response;
}

async function listPoaObjects(days = null) {
  if (!days?.length) {
    const today = new Date();
    days = [0, 1].map(offset => { const date = new Date(today); date.setUTCDate(date.getUTCDate() - offset); return date.toISOString().slice(0, 10); });
  }
  const objects = new Map();
  for (const day of days) {
    let pageToken;
    do {
      const query = new URLSearchParams({ prefix: `${poaPrefix}${day}/`, fields: 'items(name,size,updated),nextPageToken', maxResults: '1000' });
      if (pageToken) query.set('pageToken', pageToken);
      const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(gcsBucket)}/o?${query}`;
      const response = await gcsRequest(url);
      const data = await response.json();
      for (const item of data.items || []) if (/\.(h5|hdf5)$/i.test(item.name)) objects.set(item.name, item);
      pageToken = data.nextPageToken;
    } while (pageToken);
  }
  return [...objects.values()].sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
}

async function getHistoryCatalog(source, day) {
  if (!Object.hasOwn(sourceDirs, source)) throw new Error('Fonte de radar inv\u00e1lida.');
  const range = brazilDayRange(day);
  const cacheKey = `${source}|${day}`;
  const cached = historyCatalogs.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.files;

  let files;
  if (source === 'chapeco') {
    if (!ftpPassword) throw new Error('Configure FTP_PASS para consultar o histórico de Chapecó.');
    const ftp = await openFtp();
    try { files = (await listFtpFiles(ftp)).filter(file => isSupportedChapecoFile(file.name)).map(file => ({ ...file, source, objectName: file.name })); }
    finally { ftp.close(); }
  } else {
    files = (await listPoaObjects(range.utcDays)).map(object => ({
      name: safeName(object.name), objectName: object.name,
      modifiedAt: object.updated || null,
      size: object.size != null && Number.isFinite(Number(object.size)) ? Number(object.size) : null,
      source
    }));
  }

  files = files.filter(file => {
    const timestamp = Date.parse(file.modifiedAt || '');
    return Number.isFinite(timestamp) && timestamp >= range.start && timestamp < range.end;
  }).sort((a, b) => Date.parse(a.modifiedAt) - Date.parse(b.modifiedAt));
  historyCatalogs.set(cacheKey, { files, expiresAt: Date.now() + HISTORY_CATALOG_TTL_MS });
  if (historyCatalogs.size > 20) historyCatalogs.delete(historyCatalogs.keys().next().value);
  return files;
}

export async function listRadarHistory(source, day) {
  return (await getHistoryCatalog(source, day)).map(({ name, modifiedAt, size }) => ({ name, modifiedAt, size, source }));
}

async function resolveHistoricalRadarFile(source, day, filename) {
  const file = (await getHistoryCatalog(source, day)).find(item => item.name === filename);
  if (!file) return null;
  const destination = path.join(sourceDirs[source], safeName(file.name));
  let localInfo = null;
  try { localInfo = await stat(destination); } catch {}
  const remoteTimestamp = Date.parse(file.modifiedAt || '');
  const changed = !localInfo
    || (file.size !== null && localInfo.size !== file.size)
    || (Number.isFinite(remoteTimestamp) && Math.abs(localInfo.mtimeMs - remoteTimestamp) >= 1000);
  if (!changed) return destination;

  if (source === 'chapeco') {
    if (!ftpPassword) throw new Error('Configure FTP_PASS para consultar o histórico de Chapecó.');
    const ftp = await openFtp();
    try { await saveAtomically(source, file.name, target => ftp.download(file.objectName, target), file.size, file.modifiedAt); }
    finally { ftp.close(); }
  } else {
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(gcsBucket)}/o/${encodeURIComponent(file.objectName)}?alt=media`;
    await saveAtomically(source, file.name, async target => {
      const response = await gcsRequest(url);
      await pipeline(response.body, createWriteStream(target));
    }, file.size, file.modifiedAt);
  }
  return destination;
}

async function pollPoa() {
  status.poa.lastChecked = new Date().toISOString();
  const objects = await listPoaObjects();
  if (!objects.length) throw new Error(`Nenhum ODIM .h5 encontrado em ${poaPrefix} para hoje ou ontem (UTC).`);
  status.poa.latestRemote = objects[0].name;
  for (const object of objects.slice(0, keepFiles)) {
    const name = safeName(object.name);
    const destination = path.join(sourceDirs.poa, name);
    let localInfo = null;
    try { localInfo = await stat(destination); } catch {}
    const remoteTimestamp = Date.parse(object.updated || '');
    const changed = !localInfo
      || !localInfo.size
      || (object.size !== undefined && localInfo.size !== Number(object.size))
      || (Number.isFinite(remoteTimestamp) && Math.abs(localInfo.mtimeMs - remoteTimestamp) >= 1000);
    if (changed) {
      const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(gcsBucket)}/o/${encodeURIComponent(object.name)}?alt=media`;
      await saveAtomically('poa', name, async target => {
        const response = await gcsRequest(url);
        await pipeline(response.body, createWriteStream(target));
      }, object.size === undefined ? null : Number(object.size), object.updated);
    }
  }
  await cleanOldFiles('poa', '.h5');
  await cleanOldFiles('poa', '.hdf5');
  status.poa.lastSuccess = new Date().toISOString();
  status.poa.error = null;
}

async function pollChapeco() {
  status.chapeco.lastChecked = new Date().toISOString();
  if (!ftpPassword) throw new Error('FTP_PASS não está configurada.');
  const ftp = await openFtp();
  try {
    const recentFiles = latestChapecoFiles((await listFtpFiles(ftp)).filter(file => isSupportedChapecoFile(file.name)));
    const latest = recentFiles[0];
    if (!latest) throw new Error('Nenhum produto Rainbow suportado foi encontrado no FTP de Chapecó.');
    status.chapeco.latestRemote = recentFiles.find(file => /dbz\.vol$/i.test(file.name))?.name || latest.name;
    for (const file of recentFiles) {
      const destination = path.join(sourceDirs.chapeco, safeName(file.name));
      let localInfo = null;
      try { localInfo = await stat(destination); } catch {}
      const remoteTimestamp = Date.parse(file.modifiedAt || '');
      const changed = !localInfo
        || (file.size !== null && localInfo.size !== file.size)
        || (Number.isFinite(remoteTimestamp) && Math.abs(localInfo.mtimeMs - remoteTimestamp) >= 1000);
      if (changed) await saveAtomically('chapeco', file.name, target => ftp.download(file.name, target), file.size, file.modifiedAt);
    }
    await cleanOldFiles('chapeco', '.vol');
    status.chapeco.lastSuccess = new Date().toISOString();
    status.chapeco.error = null;
  } finally { ftp.close(); }
}

async function runWorker(source, poll) {
  while (!stopped) {
    try { await poll(); }
    catch (error) { status[source].error = error.message; console.error(`[radar:${source}] ${error.message}`); }
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}

export function startRadarIngestion() {
  mkdir(sourceDirs.chapeco, { recursive: true }).catch(error => console.error(`[radar:chapeco] ${error.message}`));
  mkdir(sourceDirs.poa, { recursive: true }).catch(error => console.error(`[radar:poa] ${error.message}`));
  void runWorker('chapeco', pollChapeco);
  void runWorker('poa', pollPoa);
  return () => { stopped = true; };
}
