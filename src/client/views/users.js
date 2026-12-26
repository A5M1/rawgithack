import { empty, esc, formatDate } from '../shared/dom.js';

export const renderUsers = async (context) => {
  const view = document.getElementById('view');
  view.innerHTML = `
    <h1>Users</h1>
    <p class="lead">Registered accounts and their roles.</p>
    <div id="users">${empty('Loading…')}</div>
  `;

  const container = document.getElementById('users');

  try {
    const data = await context.api('/api/admin/users');
    const users = data.users || [];
    container.innerHTML = `
      <table>
        <thead>
          <tr><th>Username</th><th>Role</th><th>Created</th></tr>
        </thead>
        <tbody>
          ${users.map((user) => `
            <tr>
              <td><a data-route="/dashboard/users/${encodeURIComponent(user.username)}" href="/dashboard/users/${encodeURIComponent(user.username)}">${esc(user.username)}</a></td>
              <td><span class="role ${user.role === 'admin' ? 'admin' : ''}">${esc(user.role)}</span></td>
              <td class="muted">${esc(formatDate(user.createdAt))}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  } catch (error) {
    container.innerHTML = empty(error.message);
  }
};