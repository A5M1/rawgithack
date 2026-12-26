import {
  HOST_SESSION_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  clearSessionCookies,
  generateRecoveryCodes,
  hashPassword,
  hashRecoveryCode,
  hashSessionToken,
  isSafeRedirect,
  isUsername,
  newSessionToken,
  normalizeRecoveryCode,
  parseCookies,
  secretsMatch,
  sessionCookie,
  verifyPassword,
} from './auth.js';
import { storeFor } from './db.js';
import {
  clientIp,
  enforceRateLimit,
  escapeHtml,
  isSecureRequest,
  logSecurityEvent,
  pageSecurityHeaders,
  readBody,
  send,
} from './http.js';
import { WEB_ROOT, render } from './templates.js';
import { currentUser, needsRecoveryCodes, sessionFor } from './sessions.js';
import { loginVars, sendError, siteVars } from './pages.js';

const DUMMY_PASSWORD_HASH = 'scrypt$16384$8$1$5b096832f7165510b3dcd67115b2ef6e$056f0ae79c7d0dbc332345be54be7e0124d65bc01133f840909b95959b83e4684e399463b91fe163dfc2c8174efc2b2583269603c2b6989d489fc4738647049d';

export async function sendLoginPage(res, hostContext, { status = 200, error = '', notice = '', next = '/' } = {}) {
  const body = await render(WEB_ROOT, 'login.html', loginVars(hostContext, {
    error: escapeHtml(error),
    notice: escapeHtml(notice),
    next: escapeHtml(isSafeRedirect(next)),
  }));

  send(res, status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...pageSecurityHeaders(),
  }, body);
}

export async function handleLogin(req, res, options, hostContext) {
  const store = await storeFor(options);
  const url = new URL(req.url, 'https://localhost');
  const next = isSafeRedirect(url.searchParams.get('next') || '/');

  if (req.method === 'GET' || req.method === 'HEAD') {
    if (store) {
      const user = await currentUser(req, store);
      if (user) {
        send(res, 302, { Location: next, 'Cache-Control': 'no-store' }, '');
        return;
      }
    }

    await sendLoginPage(res, hostContext, {
      notice: url.searchParams.get('reset') === '1'
        ? 'Password reset. Sign in to view your new recovery codes.'
        : '',
      next,
    });
    return;
  }

  if (req.method !== 'POST') {
    send(res, 405, { Allow: 'GET, POST', 'Content-Type': 'text/plain' }, 'Method Not Allowed');
    return;
  }

  if (!store) {
    await sendLoginPage(res, hostContext, {
      status: 503,
      error: 'Authentication is not configured (MONGODB_URI is missing).',
    });
    return;
  }

  const params = new URLSearchParams(await readBody(req));
  const username = params.get('username') || '';
  const password = params.get('password') || '';
  const target = isSafeRedirect(params.get('next') || '/');
  const ip = clientIp(req);

  if (!enforceRateLimit(
    res,
    `login-ip:${ip}`,
    { windowMs: 15 * 60 * 1000, max: 60 },
    'too many login attempts',
  )) {
    return;
  }

  if (!enforceRateLimit(
    res,
    `login:${ip}:${username}`,
    { windowMs: 15 * 60 * 1000, max: 10 },
    'too many login attempts',
  )) {
    return;
  }

  if (!isUsername(username) || !password) {
    logSecurityEvent('login_failed', { username, ip, reason: 'invalid_input' });
    await sendLoginPage(res, hostContext, {
      status: 401,
      error: 'Invalid username or password.',
      next: target,
    });
    return;
  }

  const user = await store.getUser(username);
  const valid = await verifyPassword(password, user?.passwordHash || DUMMY_PASSWORD_HASH);

  if (!valid || !user) {
    logSecurityEvent('login_failed', { username, ip, reason: 'invalid_credentials' });
    await sendLoginPage(res, hostContext, {
      status: 401,
      error: 'Invalid username or password.',
      next: target,
    });
    return;
  }

  logSecurityEvent('login_success', {
    username,
    ip,
    recoveryRequired: needsRecoveryCodes(user),
  });

  let pendingRecoveryCodes = null;

  if (needsRecoveryCodes(user)) {
    const codes = generateRecoveryCodes();
    await store.setRecoveryCodes(
      username,
      codes.map((code) => ({ hash: hashRecoveryCode(code) })),
    );
    pendingRecoveryCodes = codes;
    logSecurityEvent('recovery_codes_generated', { username });
  }

  const { token, hash } = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await store.createSession(
    hash,
    username,
    expiresAt,
    pendingRecoveryCodes ? { pendingRecoveryCodes } : {},
  );

  const destination = pendingRecoveryCodes
    ? '/recovery-codes'
    : (target === '/' ? '/dashboard' : target);

  send(res, 303, {
    Location: destination,
    'Set-Cookie': sessionCookie(token, { secure: isSecureRequest(req) }),
    'Cache-Control': 'no-store',
  }, '');
}

export async function handleLogout(req, res, options) {
  const store = await storeFor(options);
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[HOST_SESSION_COOKIE] || cookies[SESSION_COOKIE];

  if (store && token) {
    await store.deleteSession(hashSessionToken(token));
    logSecurityEvent('logout', { ip: clientIp(req) });
  }

  send(res, 303, {
    Location: '/login',
    'Set-Cookie': clearSessionCookies({ secure: isSecureRequest(req) }),
    'Cache-Control': 'no-store',
  }, '');
}

export async function sendRecoveryCodesPage(res, hostContext, user, codes, { status = 200, error = '' } = {}) {
  const body = await render(WEB_ROOT, 'recovery-codes.html', {
    title: 'Recovery codes',
    description: `${hostContext.siteName} - recovery codes`,
    rg_base_domain: hostContext.base,
    rg_canonical_host: hostContext.canonical,
    rg_single_host: hostContext.singleHost ? '1' : '0',
    rg_site_name: hostContext.siteName,
    rg_site_title: hostContext.siteTitle,
    rg_source_url: hostContext.sourceUrl,
    rg_user: user.username,
    rg_role: user.role,
    rg_recovery_codes: codes.join('\n'),
    error: escapeHtml(error),
  });

  send(res, status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    ...pageSecurityHeaders(),
  }, body);
}

export async function handleRecoveryCodes(req, res, options, hostContext, user) {
  const store = await storeFor(options);

  if (!store) {
    await sendError(res, 503, siteVars(hostContext), null);
    return;
  }

  const sessionInfo = await sessionFor(req, store);
  if (!sessionInfo) {
    send(res, 302, { Location: '/login', 'Cache-Control': 'no-store' }, '');
    return;
  }

  if (user.recoveryCodesAcknowledgedAt) {
    send(res, 302, { Location: '/dashboard', 'Cache-Control': 'no-store' }, '');
    return;
  }

  let codes = sessionInfo.session.pendingRecoveryCodes;

  if (!Array.isArray(codes) || !codes.length) {
    codes = generateRecoveryCodes();
    await store.setRecoveryCodes(
      user.username,
      codes.map((code) => ({ hash: hashRecoveryCode(code) })),
    );
    await store.setSessionRecoveryCodes(sessionInfo.hash, codes);
    logSecurityEvent('recovery_codes_generated', { username: user.username });
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    await sendRecoveryCodesPage(res, hostContext, user, codes);
    return;
  }

  if (req.method !== 'POST') {
    send(res, 405, { Allow: 'GET, POST', 'Content-Type': 'text/plain' }, 'Method Not Allowed');
    return;
  }

  if (!enforceRateLimit(
    res,
    `recovery-confirm:${user.username}`,
    { windowMs: 60 * 60 * 1000, max: 30 },
    'too many confirmation attempts',
  )) {
    return;
  }

  const params = new URLSearchParams(await readBody(req));
  const confirmation = params.get('confirm');
  const entered = normalizeRecoveryCode(params.get('code') || '');

  if (confirmation !== '1') {
    await sendRecoveryCodesPage(res, hostContext, user, codes, {
      status: 400,
      error: 'You must confirm that you saved the recovery codes.',
    });
    return;
  }

  const matches = codes.some((code) => (
    secretsMatch(entered, normalizeRecoveryCode(code))
  ));

  if (!matches) {
    await sendRecoveryCodesPage(res, hostContext, user, codes, {
      status: 400,
      error: 'That recovery code does not match. Enter one of the codes above.',
    });
    return;
  }

  await store.acknowledgeRecoveryCodes(user.username);
  await store.clearSessionRecoveryCodes(sessionInfo.hash);
  logSecurityEvent('recovery_codes_acknowledged', { username: user.username });

  send(res, 303, { Location: '/dashboard', 'Cache-Control': 'no-store' }, '');
}

export async function sendRecoverPage(res, hostContext, { status = 200, error = '', notice = '' } = {}) {
  const body = await render(WEB_ROOT, 'recover.html', {
    title: 'Account recovery',
    description: `${hostContext.siteName} - account recovery`,
    rg_base_domain: hostContext.base,
    rg_canonical_host: hostContext.canonical,
    rg_single_host: hostContext.singleHost ? '1' : '0',
    rg_site_name: hostContext.siteName,
    rg_site_title: hostContext.siteTitle,
    rg_source_url: hostContext.sourceUrl,
    rg_user: '',
    error: escapeHtml(error),
    notice: escapeHtml(notice),
  });

  send(res, status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    ...pageSecurityHeaders(),
  }, body);
}

export async function handleRecover(req, res, options, hostContext) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    await sendRecoverPage(res, hostContext);
    return;
  }

  if (req.method !== 'POST') {
    send(res, 405, { Allow: 'GET, POST', 'Content-Type': 'text/plain' }, 'Method Not Allowed');
    return;
  }

  const store = await storeFor(options);

  if (!store) {
    await sendRecoverPage(res, hostContext, {
      status: 503,
      error: 'Authentication database is unavailable.',
    });
    return;
  }

  const params = new URLSearchParams(await readBody(req));
  const username = params.get('username') || '';
  const code = params.get('code') || '';
  const password = params.get('password') || '';
  const confirmation = params.get('confirm') || '';
  const ip = clientIp(req);

  if (!enforceRateLimit(
    res,
    `recover:${ip}:${username}`,
    { windowMs: 60 * 60 * 1000, max: 10 },
    'too many recovery attempts',
  )) {
    return;
  }

  if (!isUsername(username) || !code) {
    await sendRecoverPage(res, hostContext, {
      status: 400,
      error: 'Invalid username or recovery code.',
    });
    return;
  }

  if (password.length < 8) {
    await sendRecoverPage(res, hostContext, {
      status: 400,
      error: 'Password must be at least 8 characters.',
    });
    return;
  }

  if (password !== confirmation) {
    await sendRecoverPage(res, hostContext, {
      status: 400,
      error: 'Passwords do not match.',
    });
    return;
  }

  const consumed = await store.consumeRecoveryCode(
    username,
    hashRecoveryCode(code),
  );

  if (!consumed) {
    logSecurityEvent('account_recovery_failed', { username, ip });
    await sendRecoverPage(res, hostContext, {
      status: 401,
      error: 'Invalid username or recovery code.',
    });
    return;
  }

  await store.updatePassword(username, await hashPassword(password));
  await store.deleteSessionsForUser(username);
  await store.resetRecoveryCodes(username);
  logSecurityEvent('account_recovered', { username, ip });

  send(res, 303, { Location: '/login?reset=1', 'Cache-Control': 'no-store' }, '');
}

export async function handleRegenerateRecoveryCodes(req, res, options, user) {
  if (req.method !== 'POST') {
    send(res, 405, { Allow: 'POST', 'Content-Type': 'application/json' },
      JSON.stringify({ error: 'method not allowed' }));
    return;
  }

  if (!enforceRateLimit(
    res,
    `recovery-regenerate:${user.username}`,
    { windowMs: 60 * 60 * 1000, max: 10 },
    'too many recovery-code regenerations',
  )) {
    return;
  }

  const store = await storeFor(options);
  const sessionInfo = store ? await sessionFor(req, store) : null;

  if (!store || !sessionInfo) {
    send(res, 401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ error: 'authentication required' }));
    return;
  }

  const codes = generateRecoveryCodes();
  await store.setRecoveryCodes(
    user.username,
    codes.map((code) => ({ hash: hashRecoveryCode(code) })),
  );
  await store.setSessionRecoveryCodes(sessionInfo.hash, codes);
  logSecurityEvent('recovery_codes_regenerated', { username: user.username });

  send(res, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    JSON.stringify({ ok: true, recoveryCodesUrl: '/recovery-codes' }));
}
