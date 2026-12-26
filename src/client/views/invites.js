import { copy } from '../shared/clipboard.js';
import { empty, esc, formatDate } from '../shared/dom.js';

export const renderInvites = async (context) => {
  const view = document.getElementById('view');
  view.innerHTML = `
    <h1>Invites</h1>
    <p class="lead">Create one-time registration links. Users can also enter a code at <a href="/register">/register</a>.</p>

    <div class="toolbar">
      <input id="invite-result" readonly placeholder="Create an invite to get a one-time registration URL">
      <button class="btn" id="invite-copy" type="button" disabled>copy</button>
      <button class="btn" id="invite-create" type="button">create invite</button>
    </div>

    <div id="invite-list" style="margin-top: 1.5em;">${empty('Loading…')}</div>
  `;

  const result = document.getElementById('invite-result');
  const copyButton = document.getElementById('invite-copy');
  const createButton = document.getElementById('invite-create');
  const list = document.getElementById('invite-list');

  const reload = async () => {
    try {
      const data = await context.api('/api/admin/invites');
      const invites = data.invites || [];
      list.innerHTML = invites.length
        ? `
          <table>
            <thead><tr><th>Created</th><th>Status</th><th>Used by</th><th></th></tr></thead>
            <tbody>
              ${invites.map((invite) => `
                <tr>
                  <td class="muted">${esc(formatDate(invite.createdAt))}</td>
                  <td class="${invite.usedAt ? 'muted' : ''}">${invite.usedAt ? 'used' : 'unused'}</td>
                  <td class="muted">${esc(invite.usedBy || '—')}</td>
                  <td>${invite.usedAt ? '' : `<button class="btn danger" data-revoke="${esc(invite.id)}" type="button">revoke</button>`}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `
        : empty('No invites yet.');
    } catch (error) {
      list.innerHTML = empty(error.message);
    }
  };

  list.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-revoke]');
    if (!button) return;
    if (!confirm('Revoke this invite?')) return;
    button.disabled = true;
    try {
      await context.api('/api/admin/invites/' + encodeURIComponent(button.dataset.revoke), { method: 'DELETE' });
      reload();
    } catch {
      button.disabled = false;
    }
  });

  createButton.addEventListener('click', async () => {
    createButton.disabled = true;
    try {
      const data = await context.api('/api/admin/invites', { method: 'POST' });
      result.value = data.url;
      copyButton.disabled = false;
      result.focus();
      result.select();
      reload();
    } catch (error) {
      result.value = error.message;
    } finally {
      createButton.disabled = false;
    }
  });

  copyButton.addEventListener('click', () => copy(result.value, copyButton));

  await reload();
};