import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { minify } from 'terser';

import {
  cacheControlFor,
  cacheTagFor,
  contentTypeFor,
  extensionOf,
  hotStatusFor,
  isDirectoryPath,
  resolveHost,
  resolvePathPrefix,
} from './config.js';
import {
  applyCacheHeaders,
  clientIp,
  enforceRateLimit,
  logSecurityEvent,
  readJson,
  send,
  upstreamRequestHeaders,
} from './http.js';
import { isAdmin } from './sessions.js';
import {
  descriptorForPublicUrl,
  descriptorForSourceUrl,
  hasPhishCookie,
  isDeploymentHost,
  legacyPublicUrl,
} from './urls.js';
import { sendError, sendPhishingNotice, siteVars } from './pages.js';

const BUNDLE_MAX_BYTES = Number(process.env.BUNDLE_MAX_BYTES) || 1024 * 1024;



export async function handleCreateProxy(req, res, store, user, hostContext) {
  if (req.method !== 'POST') {
    send(res, 405, { Allow: 'POST', 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'method not allowed' }));
    return;
  }

  if (!store) {
    send(res, 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ error: 'database is not configured' }));
    return;
  }

  if (!enforceRateLimit(
    res,
    `proxy-create:${user.username}`,
    { windowMs: 60 * 60 * 1000, max: 120 },
    'too many short-link creations',
  )) {
    return;
  }

  let body;
  try {
    body = await readJson(req);
  } catch (error) {
    send(res, error.statusCode || 400, { 'Content-Type': 'application/json' },
      JSON.stringify({ error: error.message }));
    return;
  }

  const raw = typeof body.url === 'string' ? body.url.trim() : '';
  if (!raw || raw.length > 2048) {
    send(res, 400, { 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'url is required' }));
    return;
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    send(res, 400, { 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'invalid url' }));
    return;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    send(res, 400, { 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'only http(s) urls are supported' }));
    return;
  }

  const descriptor = descriptorForPublicUrl(parsed)
    || descriptorForSourceUrl(parsed, { cdn: body.cdn !== false });
  if (!descriptor) {
    send(res, 400, { 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'url is not a supported source URL' }));
    return;
  }

  const customSlug = typeof body.slug === 'string' ? body.slug.trim() : '';
  if (customSlug && !/^[A-Za-z0-9_-]{2,64}$/.test(customSlug)) {
    send(res, 400, { 'Content-Type': 'application/json' },
      JSON.stringify({
        error: 'custom name must be 2-64 characters: letters, numbers, dash or underscore',
      }));
    return;
  }

  if (!customSlug) {
    const legacyUrl = legacyPublicUrl(descriptor, hostContext);

    logSecurityEvent('legacy_url_returned', {
      username: user.username,
      url: legacyUrl,
    });

    send(res, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ legacy: true, shortUrl: legacyUrl, url: parsed.href }));
    return;
  }

  const quota = Number(process.env.SHORT_LINK_QUOTA || 200);
  if (Number.isFinite(quota) && quota > 0) {
    const count = typeof store.countProxies === 'function'
      ? await store.countProxies(user.username)
      : 0;

    if (count >= quota) {
      send(res, 429, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      }, JSON.stringify({ error: 'short-link quota reached' }));
      return;
    }
  }

  const record = {
    ...descriptor,
    owner: user.username,
    createdAt: new Date(),
  };

  const id = customSlug;

  try {
    await store.createProxy({ _id: id, ...record });
  } catch (error) {
    if (error?.code === 11000) {
      send(res, 409, { 'Content-Type': 'application/json' },
        JSON.stringify({ error: 'that custom short name is already taken' }));
      return;
    }
    throw error;
  }

  const shortUrl = `${hostContext.scheme}://${hostContext.hostHeader}/s/${id}`;
  logSecurityEvent('short_link_created', {
    username: user.username,
    id,
    cdn: Boolean(descriptor.isCdn),
  });
  send(res, 201, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    JSON.stringify({ id, shortUrl, url: parsed.href }));
}

export function proxyJson(record, hostContext) {
  return {
    id: record._id,
    url: record.url,
    shortUrl: `${hostContext.scheme}://${hostContext.hostHeader}/s/${record._id}`,
    isCdn: Boolean(record.isCdn),
    createdAt: record.createdAt,
  };
}

export async function handleListProxies(req, res, store, user, hostContext) {
  if (!store) {
    send(res, 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ error: 'database is not configured' }));
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, { Allow: 'GET, POST', 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'method not allowed' }));
    return;
  }

  const records = await store.listProxies(user.username);
  send(res, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    JSON.stringify({ proxies: records.map((record) => proxyJson(record, hostContext)) }));
}

export async function handleDeleteProxy(req, res, store, user, id) {
  if (!store) {
    send(res, 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ error: 'database is not configured' }));
    return;
  }

  const deleted = await store.deleteProxy(id, user.username);
  if (!deleted) {
    send(res, 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ error: 'proxy not found' }));
    return;
  }

  const tag = `p${id}`;
  let purged = false;
  try {
    const { invalidateByTag } = await import('@vercel/functions');
    await invalidateByTag(tag);
    purged = true;
  } catch {
    

  }

  logSecurityEvent('short_link_deleted', {
    username: user.username,
    id,
    purged,
  });

  const status = !purged && process.env.VERCEL ? 502 : 200;
  send(res, status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    JSON.stringify({
      deleted: true,
      purged,
      tag,
      ...(purged ? {} : { warning: 'cache invalidation failed; cached response may persist' }),
    }));
}

export async function handleBundle(req, res, options, hostContext, pathname, context) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 403, { 'Content-Type': 'text/html; charset=utf-8' }, '');
    return;
  }

  const match = pathname.match(/^\/b\/(.+)$/);
  if (!match) {
    await sendError(res, 404, context.vars, context.tag);
    return;
  }

  const rest = match[1];
  const segments = rest.split('/');
  if (segments.length !== 4 || segments.some((segment) => !segment)) {
    send(res, 400, { 'Content-Type': 'text/plain' }, 'Bad Request');
    return;
  }

  const [bundleUser, bundleRepo, bundleRef] = segments;
  const fileNames = segments[3].split('+');
  if (fileNames.length === 0 || fileNames.some((name) => !name)) {
    send(res, 400, { 'Content-Type': 'text/plain' }, 'Bad Request');
    return;
  }

  const minifyOutput = segments[3].includes('.min.');

  const parts = [];
  let totalBytes = 0;
  const { fetchImpl } = options;

  for (const fileName of fileNames) {
    let descriptor;
    try {
      descriptor = descriptorForSourceUrl(
        new URL(`https://raw.githubusercontent.com/${bundleUser}/${bundleRepo}/${bundleRef}/${fileName}`),
      );
    } catch {
      send(res, 400, { 'Content-Type': 'text/plain' }, 'Bad Request');
      return;
    }
    if (!descriptor) {
      send(res, 400, { 'Content-Type': 'text/plain' }, 'Bad Request');
      return;
    }

    let upstream;
    try {
      upstream = await fetchImpl(`https://${descriptor.origin}${descriptor.path}${descriptor.search}`, {
        method: 'GET',
        headers: upstreamRequestHeaders(req),
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      await sendError(res, 502, context.vars, context.tag);
      return;
    }

    if (upstream.status >= 400) {
      await upstream.body?.cancel();
      await sendError(res, 502, context.vars, context.tag);
      return;
    }

    const bytes = new Uint8Array(await upstream.arrayBuffer());
    totalBytes += bytes.length;
    if (totalBytes > BUNDLE_MAX_BYTES) {
      send(res, 400, { 'Content-Type': 'text/plain' }, 'Bad Request');
      return;
    }
    parts.push(Buffer.from(bytes).toString('utf8'));
  }

  let body = parts.join('\n');
  if (minifyOutput) {
    let minified;
    try {
      const result = await minify(body);
      if (result.error) throw result.error;
      minified = result.code;
    } catch {
      await sendError(res, 500, context.vars, context.tag);
      return;
    }
    body = minified;
  }

  const headers = {
    'Content-Type': 'application/javascript; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'none',
    'Access-Control-Allow-Origin': '*',
  };

  applyCacheHeaders(
    headers,
    cacheControlFor({ status: 200, isCdn: false, contentType: 'application/javascript; charset=utf-8' }),
    context.tag,
  );

  if (req.method === 'HEAD') {
    res.statusCode = 200;
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    res.end();
    return;
  }

  send(res, 200, headers, body);
}

export async function handleShortProxy(req, res, options, hostContext) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 403, { 'Content-Type': 'text/plain' }, 'Forbidden');
    return;
  }

  const id = new URL(req.url, 'https://localhost').pathname.slice(3);
  if (!/^[A-Za-z0-9_-]{2,64}$/.test(id)) {
    await sendError(res, 404, siteVars(hostContext), null);
    return;
  }

  const store = await storeFor(options);
  const record = store ? await store.getProxy(id) : null;

  if (!record || !record.origin || !record.path) {
    await sendError(res, 404, siteVars(hostContext), null);
    return;
  }

  const contentType = record.contentType
    || contentTypeFor(extensionOf(record.path));

  const context = {
    origin: record.origin,
    isCdn: Boolean(record.isCdn),
    pathname: record.path,
    search: record.search || '',
    contentType,
    tag: `p${id}`,
    vars: {
      request_uri: `/s/${id}`,
      http_host: hostContext.hostHeader,
      rg_origin: record.origin,
      rg_origin_uri: `${record.path}${record.search || ''}`,
      rg_base_domain: hostContext.base,
      rg_canonical_host: hostContext.canonical,
      rg_single_host: hostContext.singleHost ? '1' : '0',
      rg_site_name: hostContext.siteName,
    rg_site_title: hostContext.siteTitle,
      rg_source_url: hostContext.sourceUrl,
      rg_user: '',
    },
  };

  if (
    contentType?.startsWith('text/html')
    && req.headers['sec-fetch-dest'] === 'document'
    && !hasPhishCookie(req.headers.cookie)
  ) {
    await sendPhishingNotice(req, res, context.vars);
    return;
  }

  await proxyFile(req, res, { fetchImpl: options.fetchImpl || globalThis.fetch }, context);
}

export async function handlePurge(req, res, store, user) {
  if (req.method !== 'DELETE') {
    send(res, 405, { Allow: 'DELETE', 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'method not allowed' }));
    return;
  }

  if (!enforceRateLimit(
    res,
    `purge:${user?.username || clientIp(req)}`,
    { windowMs: 60 * 1000, max: 60 },
    'too many purge requests',
  )) {
    return;
  }

  const url = new URL(req.url, 'https://localhost');
  const target = url.searchParams.get('url');
  if (!target) {
    send(res, 400, { 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'missing url parameter' }));
    return;
  }

  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    send(res, 400, { 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'invalid url parameter' }));
    return;
  }

  const hostname = parsed.hostname.toLowerCase();
  const resolved = resolveHost(hostname);
  const singleHost = isDeploymentHost(hostname)
    && (!resolved.known || hostname.endsWith('.vercel.app'));

  const shortMatch = parsed.pathname.match(/^\/s\/([A-Za-z0-9_-]{2,64})\/?$/);
  let tag;

  if (shortMatch) {
    const record = store ? await store.getProxy(shortMatch[1]) : null;
    if (!record) {
      send(res, 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        JSON.stringify({ error: 'short link not found' }));
      return;
    }

    if (!isAdmin(user) && record.owner !== user?.username) {
      send(res, 403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        JSON.stringify({ error: 'not allowed to purge this short link' }));
      return;
    }

    tag = `p${shortMatch[1]}`;
  } else {
    if (!isAdmin(user)) {
      send(res, 403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        JSON.stringify({ error: 'admin access required to purge file URLs' }));
      return;
    }

    let filePath = parsed.pathname;
    let prefix = null;

    if (singleHost) {
      const segment = filePath.split('/')[1]?.toLowerCase() ?? '';
      prefix = resolvePathPrefix(segment);
      if (prefix) {
        filePath = filePath.slice(segment.length + 1) || '/';
        if (!filePath.startsWith('/')) filePath = `/${filePath}`;
      }
    }

    if (isDirectoryPath(filePath)) filePath = `${filePath}index.html`;

    const origin = prefix?.origin || resolved.origin || hostname;
    tag = cacheTagFor(origin, filePath);
  }

  try {
    const { invalidateByTag } = await import('@vercel/functions');
    await invalidateByTag(tag);
    logSecurityEvent('cache_purge', { username: user?.username || null, tag });
    send(res, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ purged: tag }));
  } catch (error) {
    send(res, 501, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({
        error: 'cache invalidation is only available on Vercel',
        detail: String(error?.message || error),
      }));
  }
}

export async function proxyFile(req, res, options, context) {
  const { origin, isCdn, contentType, pathname, search, tag, vars } = context;
  const { fetchImpl } = options;
  const target = `https://${origin}${pathname}${search}`;

  let upstream;
  try {
    upstream = await fetchImpl(target, {
      method: 'GET',
      headers: upstreamRequestHeaders(req),
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    await sendError(res, 502, vars, tag);
    return;
  }

  if (upstream.status >= 400) {
    await upstream.body?.cancel();
    await sendError(res, upstream.status, vars, tag);
    return;
  }

  const upstreamContentType = upstream.headers.get('content-type') || '';
  const hotStatus = !isCdn && !(contentType && contentType.startsWith('text/html'))
    ? hotStatusFor(`${origin}${pathname}`)
    : undefined;

  

  

  const responseType = contentType || upstreamContentType || 'application/octet-stream';

  const headers = {
    'Content-Type': responseType,
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'none',
    'Access-Control-Allow-Origin': '*',
  };

  if (
    /text\/html|image\/svg\+xml|application\/xhtml\+xml|(?:text|application)\/(?:xml|xslt\+xml)/.test(responseType)
  ) {
    headers['Content-Security-Policy'] =
      'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads';
  }

  if (contentType) {
    applyCacheHeaders(
      headers,
      cacheControlFor({
        status: upstream.status,
        isCdn,
        contentType,
        hotStatus,
      }),
      tag,
    );
  } else {
    applyCacheHeaders(
      headers,
      cacheControlFor({ status: upstream.status, isCdn, contentType }),
      tag,
    );
  }

  for (const name of ['accept-ranges', 'content-range', 'etag', 'last-modified']) {
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }

  const location = upstream.headers.get('location');
  if (location) {
    try {
      const resolved = new URL(location, target);

      if (resolved.host === origin) {
        const scheme = isSecureRequest(req) ? 'https' : 'http';
        headers.Location = `${scheme}://${vars.http_host}${resolved.pathname}${resolved.search}${resolved.hash}`;
      } else if (resolved.host === vars.http_host) {
        headers.Location = resolved.href;
      }
      

    } catch {
      

    }
  }

  res.statusCode = upstream.status;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);

  if (req.method === 'HEAD' || !upstream.body) {
    res.end();
    return;
  }

  try {
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch {
    

  }
}
