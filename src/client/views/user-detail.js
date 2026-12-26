import { bindProxyActions, proxyRow } from '../shared/proxies.js';
import { empty, esc } from '../shared/dom.js';

export const renderUserDetail = async (context) => {
  const { route } = context;
  const username = route.username;
  const view = document.getElementById('view');
  view.innerHTML = `
    <h1>/dashboard/users/${esc(username)}</h1>
    <p class="lead">Admin controls for this user.</p>
    <div id="user-detail">${empty('Loading…')}</div>
  `;

  const container = document.getElementById('user-detail');

  try {
    const data = await context.api('/api/admin/users/' + encodeURIComponent(username));
    const user = data.user;
    const proxies = data.proxies || [];

    container.innerHTML = `
      <div class="card">
        <div>
          <strong>${esc(user.username)}</strong>
          <span class="role ${user.role === 'admin' ? 'admin' : ''}">${esc(user.role)}</span>
        </div>
        <div class="card-actions">
          <label for="role-select" class="muted">Role</label>
          <select id="role-select">
            <option value="user" ${user.role === 'user' ? 'selected' : ''}>user</option>
            <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>admin</option>
          </select>
          <button class="btn" id="role-save" type="button">save</button>
          <button class="btn danger" id="user-delete" type="button">delete</button>
          <a class="btn" data-route="/dashboard/users" href="/dashboard/users">back</a>
        </div>
      </div>

      <p class="error" id="admin-status"></p>

      <h2>Short links</h2>
      <div id="user-links">
        ${proxies.length
          ? proxies.map((proxy) => proxyRow(proxy, { admin: true })).join('')
          : empty('No short links yet.')}
      </div>
    `;

    const roleSelect = document.getElementById('role-select');
    const status = document.getElementById('admin-status');
    const linkList = document.getElementById('user-links');
    const reload = () => renderUserDetail(context);
    bindProxyActions(linkList, proxies, { reload, admin: true });

    document.getElementById('role-save').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      status.textContent = '';
      try {
        await context.api('/api/admin/users/' + encodeURIComponent(username), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: roleSelect.value }),
        });
        status.textContent = 'saved';
        renderUserDetail(context);
      } catch (error) {
        status.textContent = error.message;
        button.disabled = false;
      }
    });

    document.getElementById('user-delete').addEventListener('click', async (event) => {
      if (!confirm('Delete user ' + username + ' and all their short links?')) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await context.api('/api/admin/users/' + encodeURIComponent(username), { method: 'DELETE' });
        context.navigate('/dashboard/users');
      } catch (error) {
        status.textContent = error.message;
        button.disabled = false;
      }
    });
  } catch (error) {
    container.innerHTML = empty(error.message);
  }
};