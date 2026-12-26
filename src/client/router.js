export const routeInfo = (path = location.pathname) => {
  const normalized = path.replace(/\/+$/, '');
  if (!normalized.startsWith('/dashboard')) return { view: 'links' };

  const parts = normalized.slice('/dashboard'.length).split('/').filter(Boolean);
  if (parts[0] === 'account') return { view: 'account' };
  if (parts[0] === 'invites') return { view: 'invites' };
  if (parts[0] === 'users') {
    if (parts[1]) return { view: 'user', username: decodeURIComponent(parts[1]) };
    return { view: 'users' };
  }
  return { view: 'links' };
};

export const createRouter = (context) => {
  const { viewer, role, api, views } = context;
  const navLinks = Array.from(document.querySelectorAll('[data-route]'));

  const setActive = (path) => {
    for (const link of navLinks) {
      const target = link.dataset.route;
      link.classList.toggle(
        'active',
        path === target || path.startsWith(target + '/'),
      );
    }
  };

  const navigate = (path, { replace = false } = {}) => {
    if (replace) history.replaceState({}, '', path);
    else history.pushState({}, '', path);
    render();
  };

  const render = async () => {
    const path = location.pathname.replace(/\/+$/, '') || '/dashboard';
    const route = routeInfo(path);
    const adminRoute = route.view === 'users' || route.view === 'invites' || route.view === 'user';

    if (adminRoute && role !== 'admin') {
      history.replaceState({}, '', '/dashboard/links');
      return render();
    }

    setActive(path);
    const view = views[route.view];
    if (!view) return;
    await view({ ...context, route, navigate });
  };

  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-route]');
    if (!link) return;
    event.preventDefault();
    navigate(link.getAttribute('data-route'));
  });

  window.addEventListener('popstate', render);

  if (location.pathname === '/dashboard' || location.pathname === '/dashboard/') {
    history.replaceState({}, '', '/dashboard/links');
  }

  return { routeInfo, navigate, setActive, render, start: render };
};