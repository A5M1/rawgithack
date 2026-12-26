import {
  contentTypeFor,
  extensionOf,
  isDirectoryPath,
  isFileLikePath,
  prefixForOrigin,
  resolveHost,
  resolvePathPrefix,
} from './config.js';

export const PHISH_COOKIE = '__Http-phish';


export function isDeploymentHost(hostname) {
  return process.env.VERCEL_ENV === 'preview'
    || process.env.VERCEL_ENV === 'development'
    || hostname.endsWith('.vercel.app')
    || hostname === 'localhost'
    || hostname === '127.0.0.1'
    || hostname === '::1';
}

export function hasPhishCookie(cookieHeader) {
  if (!cookieHeader) return false;
  return cookieHeader
    .split(';')
    .some((part) => part.trim().startsWith(`${PHISH_COOKIE}=`));
}

export function refererMatches(referer, host, requestUri) {
  if (!referer) return false;
  try {
    const url = new URL(referer);
    return `${url.host}${url.pathname}${url.search}` === `${host}${requestUri}`;
  } catch {
    return false;
  }
}

export function repoPathFor(pathname) {
  const match = pathname.match(/^\/[^/]+\/[^/]+\//);
  return match ? match[0] : '/';
}

export function publicRepoPathFor(publicPathname, routingPath, singleHost) {
  const repo = repoPathFor(routingPath);
  if (!singleHost) return repo;

  const prefix = publicPathname.split('/')[1]?.toLowerCase();
  if (!prefix || !resolvePathPrefix(prefix)) return repo;

  return `/${prefix}${repo}`;
}

export function descriptorForPublicUrl(parsed) {
  const hostname = parsed.hostname.toLowerCase();
  const hostInfo = resolveHost(hostname);
  const deployment = isDeploymentHost(hostname);
  const singleHost = deployment
    && (!hostInfo.known || hostname.endsWith('.vercel.app'));

  let origin = hostInfo.origin;
  let isCdn = hostInfo.isCdn;
  let filePath = parsed.pathname;

  if (!hostInfo.known) {
    if (!singleHost) return null;
    origin = 'raw.githubusercontent.com';
    isCdn = false;
  }

  if (singleHost) {
    const segment = filePath.split('/')[1]?.toLowerCase() ?? '';
    const prefix = resolvePathPrefix(segment);

    if (prefix) {
      origin = prefix.origin;
      isCdn = prefix.isCdn;
      filePath = filePath.slice(segment.length + 1) || '/';
      if (!filePath.startsWith('/')) filePath = `/${filePath}`;
    }
  }

  if (isDirectoryPath(filePath)) filePath += 'index.html';
  if (!isFileLikePath(filePath)) return null;

  const contentType = contentTypeFor(extensionOf(filePath));
  if (!contentType) return null;

  return {
    origin,
    isCdn,
    path: filePath,
    search: parsed.search || '',
    contentType,
    url: parsed.href,
  };
}

export function descriptorForSourceUrl(parsed, { cdn = true } = {}) {
  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;
  let origin;
  let filePath;

  if (hostname === 'raw.githubusercontent.com') {
    origin = 'raw.githubusercontent.com';
    filePath = pathname;
  } else if (hostname === 'gist.githubusercontent.com') {
    origin = 'gist.githubusercontent.com';
    filePath = pathname;
  } else if (hostname === 'github.com') {
    const match = pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
    if (!match) return null;
    origin = 'raw.githubusercontent.com';
    filePath = `/${match[1]}/${match[2]}/${match[3]}`;
  } else if (hostname === 'gitlab.com') {
    const match = pathname.match(/^\/(.+?)\/(?:-\/)?(?:raw|blob)\/(.+)$/);
    if (!match) return null;
    origin = 'gitlab.com';
    filePath = `/${match[1]}/raw/${match[2]}`;
  } else if (hostname === 'bitbucket.org') {
    const match = pathname.match(/^\/([^/]+)\/([^/]+)\/(?:raw|src)\/(.+)$/);
    if (!match) return null;
    origin = 'bitbucket.org';
    filePath = `/${match[1]}/${match[2]}/raw/${match[3]}`;
  } else if (hostname === 'gitea.com') {
    const match = pathname.match(/^\/([^/]+)\/([^/]+)\/(?:raw|src)\/(.+)$/);
    if (!match) return null;
    origin = 'gitea.com';
    filePath = `/${match[1]}/${match[2]}/raw/${match[3]}`;
  } else if (hostname === 'codeberg.org') {
    const match = pathname.match(/^\/([^/]+)\/([^/]+)\/(?:raw|src)\/(.+)$/);
    if (!match) return null;
    origin = 'codeberg.org';
    filePath = `/${match[1]}/${match[2]}/raw/${match[3]}`;
  } else {
    return null;
  }

  if (isDirectoryPath(filePath)) filePath += 'index.html';
  if (!isFileLikePath(filePath)) return null;

  const contentType = contentTypeFor(extensionOf(filePath));
  if (!contentType) return null;

  return {
    origin,
    isCdn: Boolean(cdn),
    path: filePath,
    search: parsed.search || '',
    contentType,
    url: parsed.href,
  };
}

export function legacyPublicUrl(descriptor, hostContext) {
  const prefix = prefixForOrigin(descriptor.origin);
  let host;
  let pathPrefix = '';

  if (hostContext.singleHost) {
    host = hostContext.hostHeader;
    if (prefix === 'raw') {
      pathPrefix = descriptor.isCdn ? 'cdn' : '';
    } else {
      pathPrefix = `${prefix}${descriptor.isCdn ? 'cdn' : ''}`;
    }
  } else if (prefix === 'raw' && !descriptor.isCdn) {
    host = hostContext.canonical;
  } else {
    host = `${prefix}${descriptor.isCdn ? 'cdn' : ''}.${hostContext.base}`;
  }

  return `${hostContext.scheme}://${host}${pathPrefix ? `/${pathPrefix}` : ''}${descriptor.path}${descriptor.search || ''}`;
}
