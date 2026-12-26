import { api } from './shared/api.js';
import { createRouter } from './router.js';
import { renderLinks } from './views/links.js';
import { renderAccount } from './views/account.js';
import { renderUsers } from './views/users.js';
import { renderUserDetail } from './views/user-detail.js';
import { renderInvites } from './views/invites.js';

const view = document.getElementById('view');
const viewer = view?.dataset.viewer || '';
const role = view?.dataset.role || '';

const context = {
  viewer,
  role,
  api,
  views: {
    links: renderLinks,
    account: renderAccount,
    users: renderUsers,
    user: renderUserDetail,
    invites: renderInvites,
  },
};

createRouter(context).start();