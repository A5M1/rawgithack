import { api } from './api.js';
import { copy } from './clipboard.js';
import { esc, formatDate } from './dom.js';

export const proxyRow = (proxy, { admin = false } = {}) => `
  <div class="row" data-proxy-id="${esc(proxy.id)}">
    <div class="row-main">
      <a href="${esc(proxy.shortUrl)}" target="_blank" rel="noopener">${esc(proxy.shortUrl)}</a>
      <code>${esc(proxy.url)}</code>
    </div>
    <div class="row-meta">
      ${proxy.isCdn ? 'production' : 'development'}${proxy.createdAt ? ' · ' + esc(formatDate(proxy.createdAt)) : ''}
    </div>
    <div class="row-actions">
      <button class="btn" data-copy>copy</button>
      ${admin ? '' : '<button class="btn" data-purge>purge</button><button class="btn danger" data-delete>delete</button>'}
    </div>
  </div>
`;

export const bindProxyActions = (container, proxies, { reload, admin = false }) => {
  const byId = new Map(proxies.map((proxy) => [proxy.id, proxy]));

  container.addEventListener('click', async (event) => {
    const row = event.target.closest('[data-proxy-id]');
    if (!row) return;
    const proxy = byId.get(row.dataset.proxyId);
    if (!proxy) return;

    if (event.target.matches('[data-copy]')) {
      await copy(proxy.shortUrl, event.target);
      return;
    }

    if (admin) return;

    if (event.target.matches('[data-purge]')) {
      const button = event.target;
      button.disabled = true;
      try {
        const response = await fetch('/purge?' + new URLSearchParams({ url: proxy.shortUrl }), {
          method: 'DELETE',
        });
        button.textContent = response.ok ? 'purged' : 'failed';
      } catch {
        button.textContent = 'failed';
      }
      setTimeout(() => {
        button.textContent = 'purge';
        button.disabled = false;
      }, 1500);
      return;
    }

    if (event.target.matches('[data-delete]')) {
      if (!confirm('Delete ' + proxy.shortUrl + '?')) return;
      event.target.disabled = true;
      await api('/api/proxies/' + encodeURIComponent(proxy.id), { method: 'DELETE' });
      reload();
    }
  });
};