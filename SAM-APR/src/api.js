/**
 * @fileoverview Fetch wrapper with auto-injected JWT for all HTTP requests
 * to the SAM-APR backend. Manages the current token storage and
 * the automatic logout callback on 401 Unauthorized response.
 * @author Farcas Alexandru
 */

import { CONFIG } from './theme';

let _token            = null;
let _onUnauthorized   = null;

/**
 * Sets the current JWT token used for authenticating HTTP requests.
 * Called after login/register with the token received from the server, and with null on logout.
 *
 * @param {string|null} token The JWT token or null to remove it.
 */
export const setAuthToken = (token) => {
  _token = token || null;
};

/**
 * Returns the current JWT token stored in memory.
 *
 * @returns {string|null} The current JWT token or null if the user is not authenticated.
 */
export const getAuthToken = () => _token;

/**
 * Registers a callback that will be called automatically when the server responds
 * with HTTP 401 Unauthorized (expired or invalid token). Usually set to
 * the logout function from useAuth.
 *
 * @param {Function|null} cb The function to call on 401, or null to remove it.
 */
export const setUnauthorizedHandler = (cb) => {
  _onUnauthorized = cb;
};

/**
 * Wrapper over fetch() that automatically injects the Authorization header with
 * the current JWT token. If path does not start with 'http', it prefixes it with
 * CONFIG.API_URL. On HTTP 401 response, calls the registered handler
 * (usually logout).
 *
 * @param {string} path  Relative path (e.g. '/screenings') or full URL.
 * @param {object} [opts={}] Additional options for fetch (method, body, headers etc.).
 * @returns {Promise<Response>} The unmodified fetch response.
 */
export async function authFetch(path, opts = {}) {
  const url = path.startsWith('http')
    ? path
    : `${CONFIG.API_URL}${path.startsWith('/') ? path : '/' + path}`;

  const headers = {
    'Content-Type': 'application/json',
    ...(opts.headers || {}),
  };
  if (_token) {
    headers.Authorization = `Bearer ${_token}`;
  }

  const res = await fetch(url, { ...opts, headers });

  if (res.status === 401 && _onUnauthorized) {
    _onUnauthorized();
  }

  return res;
}