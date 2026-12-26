import {
  HOST_SESSION_COOKIE,
  SESSION_COOKIE,
  hashSessionToken,
  parseCookies,
} from './auth.js';


export async function currentUser(req, store) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[HOST_SESSION_COOKIE] || cookies[SESSION_COOKIE];
  if (!token) return null;

  const session = await store.getSession(hashSessionToken(token));
  if (!session?.username) return null;

  const user = await store.getUser(session.username);
  if (!user) return null;

  const role = user.role === 'admin' ? 'admin' : 'user';
  return { ...user, role };
}

export async function sessionFor(req, store) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[HOST_SESSION_COOKIE] || cookies[SESSION_COOKIE];
  if (!token) return null;

  const hash = hashSessionToken(token);
  const session = await store.getSession(hash);
  if (!session) return null;

  return { session, hash };
}

export function needsRecoveryCodes(user) {
  return Boolean(user && !user.recoveryCodesAcknowledgedAt);
}

export function isAdmin(user) {
  return user?.role === 'admin';
}
