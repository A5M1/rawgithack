import { newInviteToken } from './auth.js';
import { enforceRateLimit, logSecurityEvent, readJson, send } from './http.js';
import { proxyJson } from './proxies.js';

export async function handleAdminApi(req, res, store, user, pathname, hostContext) {
  const json = (status, body) => send(res, status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  }, JSON.stringify(body));

  if (!store) {
    json(503, { error: 'database is not configured' });
    return;
  }

  if (pathname === '/api/admin/users' || pathname === '/api/admin/users/') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(405, { error: 'method not allowed' });
      return;
    }

    const users = await store.listUsers();
    json(200, {
      users: users.map((entry) => ({
        username: entry.username,
        role: entry.role === 'admin' ? 'admin' : 'user',
        createdAt: entry.createdAt,
      })),
    });
    return;
  }

  const userMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/?$/);
  if (userMatch) {
    const username = decodeURIComponent(userMatch[1]);

    if (req.method === 'GET' || req.method === 'HEAD') {
      const target = await store.getUser(username);
      if (!target) {
        json(404, { error: 'user not found' });
        return;
      }

      const proxies = await store.listProxies(username);
      json(200, {
        user: {
          username: target.username,
          role: target.role === 'admin' ? 'admin' : 'user',
          createdAt: target.createdAt,
        },
        proxies: proxies.map((record) => proxyJson(record, hostContext)),
      });
      return;
    }

    if (req.method === 'PATCH') {
      let body;
      try {
        body = await readJson(req);
      } catch (error) {
        json(error.statusCode || 400, { error: error.message });
        return;
      }

      const role = body.role === 'admin' ? 'admin' : body.role === 'user' ? 'user' : null;
      if (!role) {
        json(400, { error: 'role must be "admin" or "user"' });
        return;
      }

      if (username === user.username && role !== 'admin') {
        json(400, { error: 'you cannot remove your own admin role' });
        return;
      }

      const changed = await store.setUserRole(username, role);
      if (!changed) {
        json(404, { error: 'user not found' });
        return;
      }

      logSecurityEvent('user_role_changed', {
        actor: user.username,
        username,
        role,
      });

      json(200, { updated: true, username, role });
      return;
    }

    if (req.method === 'DELETE') {
      if (username === user.username) {
        json(400, { error: 'you cannot delete your own account' });
        return;
      }

      const proxies = await store.listProxies(username);
      const deleted = await store.deleteUser(username);
      if (!deleted) {
        json(404, { error: 'user not found' });
        return;
      }

      logSecurityEvent('user_deleted', { actor: user.username, username });

      for (const record of proxies) {
        try {
          const { invalidateByTag } = await import('@vercel/functions');
          await invalidateByTag(`p${record._id}`);
        } catch {
          

        }
      }

      json(200, { deleted: true, username });
      return;
    }

    json(405, { error: 'method not allowed' });
    return;
  }

  if (pathname === '/api/admin/invites' || pathname === '/api/admin/invites/') {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const invites = await store.listInvites();
      json(200, {
        invites: invites.map((invite) => ({
          id: invite._id,
          createdBy: invite.createdBy,
          createdAt: invite.createdAt,
          usedAt: invite.usedAt || null,
          usedBy: invite.usedBy || null,
        })),
      });
      return;
    }

    if (req.method === 'POST') {
      if (!enforceRateLimit(
        res,
        `invite-create:${user.username}`,
        { windowMs: 60 * 60 * 1000, max: 30 },
        'too many invite creations',
      )) {
        return;
      }

      const { token, hash } = newInviteToken();
      const createdAt = new Date();
      await store.createInvite({
        _id: hash,
        createdBy: user.username,
        createdAt,
      });

      logSecurityEvent('invite_created', { username: user.username });

      json(201, {
        id: hash,
        url: `${hostContext.scheme}://${hostContext.hostHeader}/register/${token}`,
        createdAt,
      });
      return;
    }

    json(405, { error: 'method not allowed' });
    return;
  }

  const inviteMatch = pathname.match(/^\/api\/admin\/invites\/([A-Za-z0-9_-]{16,128})\/?$/);
  if (inviteMatch) {
    if (req.method !== 'DELETE') {
      json(405, { error: 'method not allowed' });
      return;
    }

    const deleted = await store.deleteInvite(inviteMatch[1]);
    if (deleted) {
      logSecurityEvent('invite_revoked', { actor: user.username, invite: inviteMatch[1] });
    }
    json(deleted ? 200 : 404, deleted
      ? { deleted: true }
      : { error: 'invite not found' });
    return;
  }

  json(404, { error: 'not found' });
}
