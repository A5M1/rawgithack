import {
  applyCacheHeaders,
  logSecurityEvent,
  readBody,
  send,
} from './http.js';
import {
  sendAsset,
  sendDashboardApp,
  sendError,
  sendFavicon,
  sendLanding,
  sendOpensearch,
  sendPhishingNotice,
  siteVars,
} from './pages.js';
import {
  PHISH_COOKIE,
  hasPhishCookie,
  isDeploymentHost,
  publicRepoPathFor,
  refererMatches,
} from './urls.js';
import { currentUser, isAdmin, needsRecoveryCodes } from './sessions.js';
import {
  CACHE_CONTROL,
  baseDomain,
  cacheTagFor,
  canonicalHost,
  contentTypeFor,
  extensionOf,
  isDirectoryPath,
  isFileLikePath,
  resolveHost,
  resolvePathPrefix,
} from './config.js';
import { storeFor } from './db.js';
import { isUsername } from './auth.js';
import {
  handleLogin,
  handleLogout,
  handleRecoveryCodes,
  handleRegenerateRecoveryCodes,
  handleRecover,
} from './auth-routes.js';
import { handleRegister } from './registration.js';
import {
  handleBundle,
  handleCreateProxy,
  handleDeleteProxy,
  handleListProxies,
  handlePurge,
  handleShortProxy,
  proxyFile,
} from './proxies.js';
import { handleAdminApi } from './admin.js';

export async function handle(req, res, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const hostHeader = req.headers.host || 'localhost';
  const hostname = hostHeader.replace(/:\d+$/, '').toLowerCase();
  const requestUri = req.url || '/';
  const url = new URL(requestUri, `http://${hostHeader}`);
  const { pathname, search } = url;
  const scheme = req.headers['x-forwarded-proto']
    || (req.socket?.encrypted ? 'https' : 'http');

  const deployment = isDeploymentHost(hostname);
  const hostInfo = resolveHost(hostname);
  const baseConfig = baseDomain();
  const singleHost = baseConfig
    ? (deployment && (!hostInfo.known || hostname.endsWith('.vercel.app')))
    : true;
  const base = singleHost ? hostname : baseConfig;
  const canonical = singleHost ? hostname : (canonicalHost() || hostname);
  const siteName = base;
  const siteTitle = process.env.GITHACK_SITE_NAME || 'Source CDN';
  const sourceUrl = process.env.GITHACK_SOURCE_URL
    || 'https://github.com/neoascetic/rawgithack';

  let resolved = hostInfo;
  let routingPath = pathname;

  if (!hostInfo.known) {
    if (!deployment) {
      send(res, 301, { Location: `https://${canonical}${requestUri}` }, '');
      return;
    }

    

    

    resolved = { known: false, origin: 'raw.githubusercontent.com', isCdn: false };
  }

  

  

  

  

  if (singleHost) {
    const segment = pathname.split('/')[1]?.toLowerCase() ?? '';
    const prefix = resolvePathPrefix(segment);

    if (prefix) {
      resolved = { known: true, origin: prefix.origin, isCdn: prefix.isCdn };
      routingPath = pathname.slice(segment.length + 1) || '/';
      if (!routingPath.startsWith('/')) routingPath = `/${routingPath}`;
    }
  }

  const context = {
    origin: resolved.origin,
    isCdn: resolved.isCdn,
    pathname: routingPath,
    search,
    tag: cacheTagFor(resolved.origin, routingPath),
    singleHost,
    vars: {
      request_uri: requestUri,
      http_host: hostHeader,
      rg_origin: resolved.origin,
      rg_origin_uri: `${routingPath}${search}`,
      rg_base_domain: base,
      rg_canonical_host: canonical,
      rg_single_host: singleHost ? '1' : '0',
      rg_site_name: siteName,
      rg_site_title: siteTitle,
      rg_source_url: sourceUrl,
    },
  };

  

  if (pathname.includes('//')) {
    const collapsed = pathname.replace(/\/{2,}/g, '/');
    send(res, 301, { Location: `${scheme}://${hostHeader}${collapsed}${search}` }, '');
    return;
  }

  

  if (/^\/index(?:\.html)?$/.test(pathname)) {
    send(res, 301, { Location: `${scheme}://${hostHeader}/` }, '');
    return;
  }

  const hostContext = { base, canonical, singleHost, hostHeader, scheme, siteName, siteTitle, sourceUrl };

  const registrationMatch = pathname.match(/^\/register\/([^/]+)\/?$/);
  if (registrationMatch) {
    try {
      await handleRegister(req, res, options, hostContext, registrationMatch[1]);
    } catch (error) {
      logSecurityEvent('database_error', {
        scope: 'register',
        name: error?.name || 'Error',
        message: error?.message || String(error),
      });
      await sendError(res, 503, siteVars(hostContext), null);
    }
    return;
  }

  if (pathname === '/register' || pathname === '/register/') {
    if (req.method === 'GET' || req.method === 'HEAD') {
      await sendRegisterStartPage(res, hostContext);
      return;
    }

    if (req.method === 'POST') {
      const params = new URLSearchParams(await readBody(req));
      const token = (params.get('token') || '').trim();
      if (!token) {
        await sendRegisterStartPage(res, hostContext);
        return;
      }
      send(res, 303, {
        Location: `/register/${encodeURIComponent(token)}`,
        'Cache-Control': 'no-store',
      }, '');
      return;
    }

    send(res, 405, { Allow: 'GET, POST', 'Content-Type': 'text/plain' }, 'Method Not Allowed');
    return;
  }

  if (pathname === '/recover' || pathname === '/recover/') {
    try {
      await handleRecover(req, res, options, hostContext);
    } catch (error) {
      logSecurityEvent('database_error', {
        scope: 'recover',
        name: error?.name || 'Error',
        message: error?.message || String(error),
      });
      await sendRecoverPage(res, hostContext, {
        status: 503,
        error: 'Authentication database is unavailable.',
      });
    }
    return;
  }

  if (pathname === '/login' || pathname === '/login/') {
    try {
      await handleLogin(req, res, options, hostContext);
    } catch (error) {
      logSecurityEvent('database_error', {
        scope: 'login',
        name: error?.name || 'Error',
        message: error?.message || String(error),
      });
      await sendLoginPage(res, hostContext, {
        status: 503,
        error: 'Authentication database is unavailable.',
      });
    }
    return;
  }

  if (pathname === '/logout' || pathname === '/logout/') {
    try {
      await handleLogout(req, res, options);
    } catch {
      send(res, 500, { 'Content-Type': 'text/plain' }, 'Logout failed');
    }
    return;
  }

  if (/^\/s\/[A-Za-z0-9_-]{2,64}\/?$/.test(pathname)) {
    try {
      await handleShortProxy(req, res, options, hostContext);
    } catch (error) {
      logSecurityEvent('database_error', {
        scope: 'short_link',
        name: error?.name || 'Error',
        message: error?.message || String(error),
      });
      await sendError(res, 503, siteVars(hostContext), null);
    }
    return;
  }

  if (/^\/b\/.+/.test(pathname)) {
    try {
      await handleBundle(req, res, options, hostContext, pathname, context);
    } catch (error) {
      logSecurityEvent('database_error', {
        scope: 'bundle',
        name: error?.name || 'Error',
        message: error?.message || String(error),
      });
      await sendError(res, 503, siteVars(hostContext), null);
    }
    return;
  }

  if (pathname === '/favicon.svg') {
    await sendFavicon(res);
    return;
  }

  if (pathname === '/favicon.ico') {
    send(res, 301, { Location: '/favicon.svg', 'Cache-Control': 'no-store' }, '');
    return;
  }

  if (pathname.startsWith('/assets/')) {
    await sendAsset(res, pathname);
    return;
  }

  if (pathname === '/opensearch.xml') {
    await sendOpensearch(res, context);
    return;
  }

  const adminPath = pathname === '/admin'
    || pathname === '/admin/'
    || pathname.startsWith('/admin/');
  const dashboardPath = pathname === '/dashboard'
    || pathname.startsWith('/dashboard/');
  const apiPath = pathname.startsWith('/api/');
  const publicFile = !adminPath && !apiPath && !dashboardPath
    && (isFileLikePath(routingPath) || isDirectoryPath(routingPath));
  const anonymousLanding = pathname === '/'
    && (req.method === 'GET' || req.method === 'HEAD');
  let store = null;
  let user = null;

  if (!publicFile) {
    try {
      store = await storeFor(options);
      if (store) {
        user = await currentUser(req, store);

        if (!user && !anonymousLanding) {
          if (req.method === 'GET' || req.method === 'HEAD') {
            const next = encodeURIComponent(requestUri);
            send(res, 302, {
              Location: `/login?next=${next}`,
              'Cache-Control': 'no-store',
            }, '');
          } else {
            send(res, 401, {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
            }, JSON.stringify({ error: 'authentication required' }));
          }
          return;
        }
      }
    } catch (error) {
      logSecurityEvent('database_error', {
        scope: 'auth',
        name: error?.name || 'Error',
        message: error?.message || String(error),
      });
      if (!anonymousLanding) {
        if (req.method === 'GET' || req.method === 'HEAD') {
          await sendError(res, 503, { rg_origin: resolved.origin }, null);
        } else {
          send(res, 503, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          }, JSON.stringify({ error: 'database unavailable' }));
        }
        return;
      }
    }

    if (user) {
      context.vars.rg_user = user.username;
      context.vars.rg_role = user.role;
    }
  }

  if (pathname === '/recovery-codes') {
    try {
      await handleRecoveryCodes(req, res, options, hostContext, user);
    } catch (error) {
      logSecurityEvent('database_error', {
        scope: 'recovery_codes',
        name: error?.name || 'Error',
        message: error?.message || String(error),
      });
      await sendError(res, 503, siteVars(hostContext), null);
    }
    return;
  }

  if (user && needsRecoveryCodes(user)) {
    if (pathname.startsWith('/api/') || (req.method !== 'GET' && req.method !== 'HEAD')) {
      send(res, 428, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      }, JSON.stringify({ error: 'recovery codes must be saved first' }));
    } else {
      send(res, 302, { Location: '/recovery-codes', 'Cache-Control': 'no-store' }, '');
    }
    return;
  }

  if (pathname === '/api/recovery-codes/regenerate') {
    await handleRegenerateRecoveryCodes(req, res, options, user);
    return;
  }

  if (pathname === '/purge' || pathname === '/purge/') {
    await handlePurge(req, res, store, user);
    return;
  }

  if (dashboardPath) {
    if (!user) {
      const next = encodeURIComponent(requestUri);
      send(res, 302, { Location: `/login?next=${next}`, 'Cache-Control': 'no-store' }, '');
      return;
    }

    if (
      (pathname.startsWith('/dashboard/users') || pathname.startsWith('/dashboard/invites'))
      && !isAdmin(user)
    ) {
      send(res, 302, { Location: '/dashboard/links', 'Cache-Control': 'no-store' }, '');
      return;
    }

    await sendDashboardApp(res, hostContext, user);
    return;
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!isAdmin(user)) {
      send(res, 403, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      }, JSON.stringify({ error: 'admin access required' }));
      return;
    }

    await handleAdminApi(req, res, store, user, pathname, hostContext);
    return;
  }

  if (pathname === '/admin' || pathname === '/admin/') {
    if (!isAdmin(user)) {
      await sendError(res, 403, context.vars, context.tag);
      return;
    }

    send(res, 302, { Location: '/dashboard/users', 'Cache-Control': 'no-store' }, '');
    return;
  }

  const adminUserMatch = pathname.match(/^\/admin\/([^/]+)\/?$/);
  if (adminUserMatch) {
    if (!isAdmin(user)) {
      await sendError(res, 403, context.vars, context.tag);
      return;
    }

    let targetName;
    try {
      targetName = decodeURIComponent(adminUserMatch[1]);
    } catch {
      await sendError(res, 404, context.vars, context.tag);
      return;
    }

    send(res, 301, {
      Location: `/dashboard/users/${encodeURIComponent(targetName)}`,
      'Cache-Control': 'no-store',
    }, '');
    return;
  }

  const profileMatch = pathname.match(/^\/([^/]+)\/?$/);
  const reservedProfileNames = new Set([
    'admin', 'login', 'logout', 'register', 'purge', 'api', 's', 'internal',
    'index.html', 'favicon.ico', 'robots.txt',
  ]);
  if (profileMatch && store && user && !reservedProfileNames.has(profileMatch[1].toLowerCase())) {
    let targetName;
    try {
      targetName = decodeURIComponent(profileMatch[1]);
    } catch {
      await sendError(res, 404, context.vars, context.tag);
      return;
    }

    if (!isUsername(targetName)) {
      await sendError(res, 404, context.vars, context.tag);
      return;
    }

    if (!isAdmin(user) && targetName !== user.username) {
      await sendError(res, 403, context.vars, context.tag);
      return;
    }

    const target = store ? await store.getUser(targetName) : null;
    if (!target) {
      await sendError(res, 404, context.vars, context.tag);
      return;
    }

    if (targetName === user.username) {
      send(res, 302, { Location: '/dashboard', 'Cache-Control': 'no-store' }, '');
      return;
    }

    if (isAdmin(user)) {
      send(res, 302, {
        Location: `/dashboard/users/${encodeURIComponent(targetName)}`,
        'Cache-Control': 'no-store',
      }, '');
      return;
    }

    await sendError(res, 403, context.vars, context.tag);
    return;
  }

  if (pathname === '/api/proxies' || pathname === '/api/proxies/') {
    if (req.method === 'POST') {
      await handleCreateProxy(req, res, store, user, hostContext);
    } else {
      await handleListProxies(req, res, store, user, hostContext);
    }
    return;
  }

  const proxyIdMatch = pathname.match(/^\/api\/proxies\/([A-Za-z0-9_-]{2,64})\/?$/);
  if (proxyIdMatch) {
    if (req.method !== 'DELETE') {
      send(res, 405, { Allow: 'DELETE', 'Content-Type': 'application/json' },
        JSON.stringify({ error: 'method not allowed' }));
      return;
    }

    await handleDeleteProxy(req, res, store, user, proxyIdMatch[1]);
    return;
  }

  if (pathname.startsWith('/api/')) {
    await sendError(res, 404, context.vars, context.tag);
    return;
  }

  if (routingPath === '/') {
    if (resolved.known && hostname !== canonical) {
      send(res, 301, { Location: `https://${canonical}/${search}` }, '');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 403, { 'Content-Type': 'text/html; charset=utf-8' }, '');
      return;
    }

    if (user) {
      send(res, 302, { Location: '/dashboard', 'Cache-Control': 'no-store' }, '');
      return;
    }

    await sendLanding(res, context);
    return;
  }

  

  if (routingPath.startsWith('/internal/')) {
    await sendError(res, 404, context.vars, context.tag);
    return;
  }

  

  let filePath = routingPath;
  if (isDirectoryPath(filePath)) filePath += 'index.html';

  if (!isFileLikePath(filePath)) {
    await sendError(res, 404, context.vars, context.tag);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    send(res, 403, { 'Content-Type': 'text/html; charset=utf-8' }, '');
    return;
  }

  context.pathname = filePath;
  context.tag = cacheTagFor(resolved.origin, filePath);

  if (req.method === 'POST') {
    if (!refererMatches(req.headers.referer, hostHeader, requestUri)) {
      send(res, 403, { 'Content-Type': 'text/html; charset=utf-8' }, '');
      return;
    }

    send(res, 303, {
      Location: `https://${hostHeader}${requestUri}`,
      'Cache-Control': CACHE_CONTROL.none,
      'Set-Cookie': `${PHISH_COOKIE}=1; Path=${publicRepoPathFor(pathname, filePath, singleHost)}; `
        + 'Max-Age=86400; SameSite=Lax; HttpOnly; Secure',
    }, '');
    return;
  }

  const extension = extensionOf(filePath);
  const contentType = contentTypeFor(extension);

  

  if (!contentType) {
    const headers = {
      Location: `https://${resolved.origin}${filePath}${search}`,
      'X-Robots-Tag': 'none',
      'Access-Control-Allow-Origin': '*',
    };
    applyCacheHeaders(headers, 'max-age=86400, public', context.tag);
    send(res, 301, headers, '');
    return;
  }

  context.contentType = contentType;

  

  if (
    contentType.startsWith('text/html')
    && req.headers['sec-fetch-dest'] === 'document'
    && !hasPhishCookie(req.headers.cookie)
  ) {
    await sendPhishingNotice(req, res, context.vars);
    return;
  }

  await proxyFile(req, res, { fetchImpl }, context);
}