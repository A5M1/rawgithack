import { bindProxyActions, proxyRow } from '../shared/proxies.js';
import { copy } from '../shared/clipboard.js';
import { empty, el, esc } from '../shared/dom.js';

export const renderLinks = async (context) => {
  const { viewer, api: apiClient } = context;
  const view = el('view');

  view.innerHTML = `
    <h1>Links</h1>
    <p class="lead">Signed in as ${esc(viewer)}. Short links can be opened without signing in.</p>

    <form id="create-form">
      <div class="create-box">
        <div class="create-row url-container">
          <input id="target" class="url" type="url" required
                 placeholder="Paste a GitHub, GitLab, Bitbucket, Gitea, Codeberg or this-instance URL">
          <select id="mode" title="Cache mode">
            <option value="cdn">production</option>
            <option value="dev">development</option>
          </select>
          <button type="submit" class="url-action-button">create</button>
        </div>
        <div class="create-custom">
          <span class="prefix">/s/</span>
          <input id="slug" class="url" placeholder="custom short name (blank = legacy URL)"
                 autocomplete="off" spellcheck="false" maxlength="64" pattern="[A-Za-z0-9_-]{2,64}">
        </div>
        <div id="create-result" class="create-result" hidden>
          <input id="short-url" class="url" readonly placeholder="Your short link">
          <button id="copy-short" class="url-action-button" type="button">copy</button>
        </div>
      </div>
    </form>

    <p id="create-error" class="error"></p>

    <h2>Your short links</h2>
    <div id="proxy-list">${empty('Loading…')}</div>
  `;

  const form = el('create-form');
  const targetEl = el('target');
  const slugEl = el('slug');
  const modeEl = el('mode');
  const errorEl = el('create-error');
  const resultEl = el('create-result');
  const shortEl = el('short-url');
  const copyShort = el('copy-short');
  const listEl = el('proxy-list');
  let proxies = [];

  const resetResult = () => {
    resultEl.hidden = true;
    errorEl.textContent = '';
  };

  targetEl.addEventListener('input', resetResult);
  slugEl.addEventListener('input', resetResult);

  el('create-result').addEventListener('click', (event) => {
    if (event.target === copyShort) copy(shortEl.value, copyShort);
  });

  const reload = async () => {
    try {
      const data = await apiClient('/api/proxies');
      proxies = data.proxies || [];
      listEl.innerHTML = proxies.length
        ? proxies.map((proxy) => proxyRow(proxy)).join('')
        : empty('No short links yet.');
      bindProxyActions(listEl, proxies, { reload });
    } catch {
      listEl.innerHTML = empty('Could not load short links.');
    }
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.textContent = '';
    resultEl.hidden = true;

    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;

    try {
      const data = await apiClient('/api/proxies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetEl.value.trim(),
          cdn: modeEl.value === 'cdn',
          slug: slugEl.value.trim() || undefined,
        }),
      });

      shortEl.value = data.shortUrl;
      resultEl.hidden = false;
      shortEl.focus();
      shortEl.select();
      targetEl.value = '';
      slugEl.value = '';
      reload();
    } catch (error) {
      errorEl.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  await reload();
};