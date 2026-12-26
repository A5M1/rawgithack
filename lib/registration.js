import {
  SESSION_TTL_SECONDS,
  generateRecoveryCodes,
  hashPassword,
  hashRecoveryCode,
  hashSessionToken,
  isValidNewUsername,
  secretsMatch,
  newSessionToken,
  sessionCookie,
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
import { sendError, siteVars } from './pages.js';



export async function sendRegisterPage(res, hostContext, { status = 200, error = '' } = {}) {
  const body = await render(WEB_ROOT, 'register.html', {
    title: 'Create account',
    description: `${hostContext.siteName} - create account`,
    rg_base_domain: hostContext.base,
    rg_canonical_host: hostContext.canonical,
    rg_single_host: hostContext.singleHost ? '1' : '0',
    rg_site_name: hostContext.siteName,
    rg_site_title: hostContext.siteTitle,
    rg_source_url: hostContext.sourceUrl,
    rg_user: '',
    error: escapeHtml(error),
  });

  send(res, status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    ...pageSecurityHeaders(),
  }, body);
}

export async function sendRegisterStartPage(res, hostContext) {
  const body = await render(WEB_ROOT, 'register-start.html', {
    title: 'Register',
    description: `${hostContext.siteName} - register`,
    rg_base_domain: hostContext.base,
    rg_canonical_host: hostContext.canonical,
    rg_single_host: hostContext.singleHost ? '1' : '0',
    rg_site_name: hostContext.siteName,
    rg_site_title: hostContext.siteTitle,
    rg_source_url: hostContext.sourceUrl,
    rg_user: '',
  });

  send(res, 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...pageSecurityHeaders(),
  }, body);
}

export async function handleRegister(req, res, options, hostContext, token) {
  const store = await storeFor(options);

  if (!store) {
    await sendRegisterPage(res, hostContext, {
      status: 503,
      error: 'Registration is not configured (MONGODB_URI is missing).',
    });
    return;
  }

  const tokenHash = hashSessionToken(token);
  const legacySecret = process.env.REGISTRATION_SECRET;
  const legacy = Boolean(legacySecret && secretsMatch(token, legacySecret));
  let invite = null;

  if (legacy) {
    if (await store.isRegistrationUsed()) {
      await sendError(res, 404, siteVars(hostContext), null);
      return;
    }
  } else {
    invite = await store.getInvite(tokenHash);
    if (!invite || invite.usedAt) {
      await sendError(res, 404, siteVars(hostContext), null);
      return;
    }
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    await sendRegisterPage(res, hostContext);
    return;
  }

  if (req.method !== 'POST') {
    send(res, 405, { Allow: 'GET, POST', 'Content-Type': 'text/plain' }, 'Method Not Allowed');
    return;
  }

  if (!enforceRateLimit(
    res,
    `register:${clientIp(req)}`,
    { windowMs: 60 * 60 * 1000, max: 20 },
    'too many registration attempts',
  )) {
    return;
  }

  const params = new URLSearchParams(await readBody(req));
  const username = params.get('username') || '';
  const password = params.get('password') || '';
  const confirmation = params.get('confirm') || '';

  if (!isValidNewUsername(username)) {
    await sendRegisterPage(res, hostContext, {
      status: 400,
      error: 'Username must be 3-32 characters using only letters, numbers and underscore. That name may also be reserved.',
    });
    return;
  }

  if (password.length < 8) {
    await sendRegisterPage(res, hostContext, {
      status: 400,
      error: 'Password must be at least 8 characters.',
    });
    return;
  }

  if (password !== confirmation) {
    await sendRegisterPage(res, hostContext, {
      status: 400,
      error: 'Passwords do not match.',
    });
    return;
  }

  const reserved = legacy
    ? await store.reserveRegistration(tokenHash)
    : await store.reserveInvite(tokenHash, username);

  if (!reserved) {
    

    await sendError(res, 404, siteVars(hostContext), null);
    return;
  }

  try {
    await store.createUser(username, await hashPassword(password), 'user');
    logSecurityEvent('registration_success', {
      username,
      ip: clientIp(req),
      legacy,
    });
  } catch (error) {
    if (legacy) await store.releaseRegistration(tokenHash);
    else await store.releaseInvite(tokenHash);

    if (error?.code === 11000) {
      await sendRegisterPage(res, hostContext, {
        status: 409,
        error: 'That username is already taken.',
      });
      return;
    }

    await sendRegisterPage(res, hostContext, {
      status: 500,
      error: 'Could not create the account.',
    });
    return;
  }

  const recoveryCodes = generateRecoveryCodes();
  await store.setRecoveryCodes(
    username,
    recoveryCodes.map((code) => ({ hash: hashRecoveryCode(code) })),
  );
  logSecurityEvent('recovery_codes_generated', { username });

  const { token: sessionToken, hash } = newSessionToken();
  let cookie = null;

  try {
    await store.createSession(
      hash,
      username,
      new Date(Date.now() + SESSION_TTL_SECONDS * 1000),
      { pendingRecoveryCodes: recoveryCodes },
    );
    cookie = sessionCookie(sessionToken, { secure: isSecureRequest(req) });
  } catch {
    

  }

  const headers = {
    Location: cookie ? '/recovery-codes' : '/login',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  };
  if (cookie) headers['Set-Cookie'] = cookie;

  send(res, 303, headers, '');
}
