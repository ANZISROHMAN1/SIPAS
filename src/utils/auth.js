const TOKEN_KEY = 'sipas_unit_token';
const USER_KEY = 'sipas_unit_user';

let interceptorInstalled = false;

export function getStoredAuthToken() {
  if (typeof window === 'undefined') return '';
  return (
    window.localStorage.getItem(TOKEN_KEY) ||
    window.sessionStorage.getItem(TOKEN_KEY) ||
    ''
  );
}

export function getStoredAuthUser() {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      window.localStorage.getItem(USER_KEY) ||
      window.sessionStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(token, user, remember = true) {
  if (typeof window === 'undefined') return;
  clearAuthSession();
  const target = remember ? window.localStorage : window.sessionStorage;
  if (token) target.setItem(TOKEN_KEY, token);
  if (user) target.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(USER_KEY);
  window.sessionStorage.removeItem(TOKEN_KEY);
  window.sessionStorage.removeItem(USER_KEY);
}

/** Automatically attach Bearer token on same-origin /api/* fetch calls. */
export function installAuthFetchInterceptor() {
  if (typeof window === 'undefined' || interceptorInstalled) return;
  interceptorInstalled = true;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    const token = getStoredAuthToken();
    if (token && url.startsWith('/api/')) {
      const headers = new Headers(init.headers || (typeof input !== 'string' ? input?.headers : undefined));
      if (!headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      return nativeFetch(input, { ...init, headers });
    }
    return nativeFetch(input, init);
  };
}
