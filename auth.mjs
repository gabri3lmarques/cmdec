import { createHmac, timingSafeEqual } from 'node:crypto';
import './env.mjs';

const COOKIE_NAME = 'cmdec_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 30;
const loginAttempts = new Map();

function getCredentials() {
  return {
    username: process.env.AUTH_USERNAME || '',
    password: process.env.AUTH_PASSWORD || ''
  };
}

export function isAuthConfigured() {
  const { username, password } = getCredentials();
  return Boolean(username && password);
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function signingKey() {
  const { username, password } = getCredentials();
  return createHmac('sha256', password).update(`cmdec-session:${username}`).digest();
}

function sign(payload) {
  return createHmac('sha256', signingKey()).update(payload).digest('base64url');
}

export function verifyLogin(username, password) {
  if (!isAuthConfigured()) return false;
  const expected = getCredentials();
  return safeEqual(username, expected.username) && safeEqual(password, expected.password);
}

export function createSessionToken() {
  const { username } = getCredentials();
  const payload = Buffer.from(JSON.stringify({ username, expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function getCookie(request, name) {
  const cookieHeader = request.headers.cookie || '';
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return '';
}

export function hasValidSession(request) {
  if (!isAuthConfigured()) return false;
  const token = getCookie(request, COOKIE_NAME);
  const separator = token.lastIndexOf('.');
  if (separator < 1) return false;
  const payload = token.slice(0, separator);
  const suppliedSignature = Buffer.from(token.slice(separator + 1), 'base64url');
  const expectedSignature = Buffer.from(sign(payload), 'base64url');
  if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature)) return false;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const { username } = getCredentials();
    return session.username === username && Number.isFinite(session.expiresAt) && session.expiresAt > Date.now();
  } catch {
    return false;
  }
}

function isSecureRequest(request) {
  const forwardedProto = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(request.socket.encrypted) || forwardedProto === 'https';
}

function cookieOptions(request) {
  const secure = isSecureRequest(request) ? '; Secure' : '';
  return `Path=/; HttpOnly; SameSite=Strict${secure}`;
}

export function setSessionCookie(response, request) {
  response.setHeader('Set-Cookie', `${COOKIE_NAME}=${createSessionToken()}; ${cookieOptions(request)}; Max-Age=${SESSION_TTL_SECONDS}`);
}

export function clearSessionCookie(response, request) {
  response.setHeader('Set-Cookie', `${COOKIE_NAME}=; ${cookieOptions(request)}; Max-Age=0`);
}

export function checkLoginRateLimit(request) {
  const now = Date.now();
  for (const [key, attempts] of loginAttempts) {
    if (now - attempts.startedAt > LOGIN_WINDOW_MS) loginAttempts.delete(key);
  }
  const address = request.socket.remoteAddress || 'unknown';
  let entry = loginAttempts.get(address);
  if (!entry || now - entry.startedAt > LOGIN_WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    loginAttempts.set(address, entry);
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) return false;
  entry.count++;
  return true;
}

export function clearLoginAttempts(request) {
  loginAttempts.delete(request.socket.remoteAddress || 'unknown');
}

export function loginRateLimitSeconds() {
  return Math.ceil(LOGIN_WINDOW_MS / 1000);
}

export function requiresHttps(request) {
  if (isSecureRequest(request)) return false;
  const host = String(request.headers.host || '').toLowerCase().split(':')[0];
  const isLocalDevelopment = process.env.NODE_ENV !== 'production'
    && (host === 'localhost' || host.startsWith('127.'));
  return !isLocalDevelopment;
}
