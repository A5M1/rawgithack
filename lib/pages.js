import path from 'node:path';
import { readFile } from 'node:fs/promises';

import { CACHE_CONTROL, baseDomain, cacheControlFor } from './config.js';
import { applyCacheHeaders, escapeHtml, pageSecurityHeaders, send } from './http.js';
import { WEB_ROOT, render } from './templates.js';

const PHISH_HTML = 'internal/phishing-notice.html';
const ERROR_HTML = 'internal/error.html';



export function siteVars(hostContext) {
  return {
    rg_site_name: hostContext.siteName,
    rg_site_title: hostContext.siteTitle,
    rg_source_url: hostContext.sourceUrl,
  };
}

export function loginVars(hostContext, extra = {}) {
  return {
    title: 'Sign in',
    description: `${hostContext.siteName} - sign in`,
    rg_base_domain: hostContext.base,
    rg_canonical_host: hostContext.canonical,
    rg_single_host: hostContext.singleHost ? '1' : '0',
    rg_site_name: hostContext.siteName,
    rg_site_title: hostContext.siteTitle,
    rg_source_url: hostContext.sourceUrl,
    rg_user: '',
    error: '',
    notice: '',
    next: '/',
    ...extra,
  };
}

export async function sendDashboardApp(res, hostContext, user) {
  const body = await render(WEB_ROOT, 'dashboard.html', {
    title: 'Dashboard',
    description: `${hostContext.siteName} - dashboard`,
    rg_base_domain: hostContext.base,
    rg_canonical_host: hostContext.canonical,
    rg_single_host: hostContext.singleHost ? '1' : '0',
    rg_site_name: hostContext.siteName,
    rg_site_title: hostContext.siteTitle,
    rg_source_url: hostContext.sourceUrl,
    rg_user: user.username,
    rg_role: user.role,
  });

  send(res, 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...pageSecurityHeaders(),
  }, body);
}

export async function sendError(res, status, vars, tag) {
  let body;
  try {
    body = await render(WEB_ROOT, ERROR_HTML, {
      rg_site_name: baseDomain() || 'Source CDN',
      rg_site_title: process.env.GITHACK_SITE_NAME || 'Source CDN',
      rg_source_url: process.env.GITHACK_SOURCE_URL
        || 'https://github.com/neoascetic/rawgithack',
      ...vars,
      status: String(status),
      title: `Error ${status}`,
      description: `${baseDomain() || 'Source CDN'} - Error ${status}`,
    });
  } catch {
    body = `<!doctype html><title>Error ${status}</title><p>Error ${status}</p>`;
  }

  const headers = { 'Content-Type': 'text/html; charset=utf-8', ...pageSecurityHeaders() };
  applyCacheHeaders(headers, cacheControlFor({ status }), tag);
  send(res, status, headers, body);
}

export async function sendPhishingNotice(req, res, vars) {
  const safeVars = {
    ...vars,
    rg_origin: escapeHtml(vars.rg_origin || ''),
    rg_origin_uri: escapeHtml(vars.rg_origin_uri || vars.request_uri || ''),
    rg_site_name: escapeHtml(vars.rg_site_name || ''),
    rg_site_title: escapeHtml(vars.rg_site_title || 'Source CDN'),
    target_url: escapeHtml(`https://${vars.http_host || ''}${vars.request_uri || '/'}`),
  };

  const body = await render(WEB_ROOT, PHISH_HTML, safeVars);
  send(res, 460, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': CACHE_CONTROL.none,
    Vary: 'Cookie',
    ...pageSecurityHeaders(),
  }, body);
}

export async function sendAsset(res, pathname) {
  const match = pathname.match(/^\/assets\/([a-z0-9-]+\.js)$/i);

  if (!match) {
    send(res, 404, { 'Content-Type': 'text/plain' }, 'Not Found');
    return;
  }

  try {
    const body = await readFile(path.join(WEB_ROOT, 'dist', match[1]));
    send(res, 200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    }, body);
  } catch {
    send(res, 404, { 'Content-Type': 'text/plain' }, 'Not Found');
  }
}

export async function sendFavicon(res) {
  try {
    const body = await render(WEB_ROOT, 'internal/icon.svg', {});
    const headers = { 'Content-Type': 'image/svg+xml' };
    applyCacheHeaders(headers, CACHE_CONTROL.immutable, 'rgfavicon');
    send(res, 200, headers, body);
  } catch {
    send(res, 404, { 'Content-Type': 'text/plain' }, 'Not Found');
  }
}

export async function sendOpensearch(res, context) {
  try {
    const body = await render(WEB_ROOT, 'internal/opensearch.xml', context.vars);
    send(res, 200, {
      'Content-Type': 'application/opensearchdescription+xml; charset=utf-8',
      'Cache-Control': 'max-age=3600, public',
    }, body);
  } catch {
    send(res, 404, { 'Content-Type': 'text/plain' }, 'Not Found');
  }
}

export async function sendLanding(res, context) {
  const body = await render(WEB_ROOT, 'landing.html', {
    ...context.vars,
    rg_show_signin: '1',
  });

  send(res, 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...pageSecurityHeaders(),
  }, body);
}
