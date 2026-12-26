import { cdnCacheControlFor } from './config.js';
import { rateLimit } from './ratelimit.js';


export function enforceRateLimit(res, key, options, message = 'too many requests') {
  const result = rateLimit(key, options);

  if (!result.allowed) {
    logSecurityEvent('rate_limit', { key, retryAfter: result.retryAfter });
    send(res, 429, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Retry-After': String(result.retryAfter),
      'X-Content-Type-Options': 'nosniff',
    }, JSON.stringify({ error: message }));
    return false;
  }

  return true;
}

export async function readBody(req, limit = 16 * 1024) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const error = new Error('request body too large');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}

export async function readJson(req) {
  const body = await readBody(req);
  try {
    return JSON.parse(body || '{}');
  } catch {
    const error = new Error('invalid JSON body');
    error.statusCode = 400;
    throw error;
  }
}

export function applyCacheHeaders(headers, cacheControl, tag) {
  headers['Cache-Control'] = cacheControl;

  const cdnCacheControl = cdnCacheControlFor(cacheControl);
  if (cdnCacheControl) {
    headers['CDN-Cache-Control'] = cdnCacheControl;
    if (tag) headers['Vercel-Cache-Tag'] = tag;
  }
}

export function send(res, status, headers, body) {
  res.statusCode = status;
  if (!headers['X-Content-Type-Options']) {
    headers['X-Content-Type-Options'] = 'nosniff';
  }
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && value !== null) res.setHeader(name, value);
  }
  res.end(body);
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function isSecureRequest(req) {
  const trustProxy = Boolean(process.env.VERCEL || process.env.TRUST_PROXY === '1');

  if (trustProxy) {
    const proto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (proto) return proto === 'https';
  }

  return Boolean(req.socket?.encrypted);
}

export function clientIp(req) {
  const trustProxy = Boolean(process.env.VERCEL || process.env.TRUST_PROXY === '1');

  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();
    if (forwarded) return forwarded;
  }

  return req.socket?.remoteAddress || 'unknown';
}

export function logSecurityEvent(event, details = {}) {
  try {
    console.log(JSON.stringify({
      type: 'security',
      event,
      at: new Date().toISOString(),
      ...details,
    }));
  } catch {
    

  }
}

export function pageSecurityHeaders() {
  return {
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
  };
}

export function upstreamRequestHeaders(req) {
  const headers = {};

  for (const name of [
    'accept',
    'accept-language',
    'if-none-match',
    'if-modified-since',
    'range',
    'user-agent',
  ]) {
    const value = req.headers[name];
    if (value) headers[name] = value;
  }

  return headers;
}
