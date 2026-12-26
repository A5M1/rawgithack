import { esc } from '../shared/dom.js';

export const renderAccount = (context) => {
  const { viewer, role } = context;
  const view = document.getElementById('view');

  view.innerHTML = `
    <h1>Account</h1>
    <p class="lead">Your account and session.</p>

    <div class="card">
      <div>
        <strong>${esc(viewer)}</strong>
        <span class="role ${role === 'admin' ? 'admin' : ''}">${esc(role)}</span>
      </div>
      <div class="card-actions">
        <a class="btn" href="/dashboard">Dashboard</a>
        <a class="btn danger" href="/logout">Sign out</a>
      </div>
    </div>

    <h2>Public links</h2>
    <p class="muted">
      Your short links under <code>/s/</code> and proxied file URLs can be opened without signing in.
      The dashboard itself requires authentication.
    </p>

    <h2>Recovery codes</h2>
    <div class="card">
      <div>
        <strong>Account recovery</strong>
        <p class="muted" style="margin:.3em 0 0;">
          Regenerate your codes to revoke all old codes and create a new set.
        </p>
      </div>
      <div class="card-actions">
        <button class="btn danger" id="regenerate-codes" type="button">regenerate codes</button>
      </div>
    </div>
    <p class="muted" id="recovery-status"></p>
  `;

  const regenerate = document.getElementById('regenerate-codes');
  const recoveryStatus = document.getElementById('recovery-status');

  regenerate.addEventListener('click', async () => {
    if (!confirm('Revoke all existing recovery codes and generate a new set?')) return;

    regenerate.disabled = true;
    recoveryStatus.textContent = '';

    try {
      await context.api('/api/recovery-codes/regenerate', { method: 'POST' });
      location.href = '/recovery-codes';
    } catch (error) {
      recoveryStatus.textContent = error.message;
      regenerate.disabled = false;
    }
  });
};