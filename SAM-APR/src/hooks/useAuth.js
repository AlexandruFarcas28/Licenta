/**
 * @fileoverview Custom React hook for managing authentication in
 * the SAM-APR application. Manages user state, login, register and logout with
 * AES-encrypted session persistence in AsyncStorage (key 'dn_session').
 * On initialization, automatically restores the saved session and configures
 * the automatic logout handler on HTTP 401 response.
 * @author Farcas Alexandru
 */

import { useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CONFIG } from '../theme';
import { encryptData, decryptData } from '../utils';
import { setAuthToken, setUnauthorizedHandler } from '../api';

const STORAGE_KEY = 'dn_session';

/**
 * React hook for user authentication. On mount, loads the encrypted session
 * from AsyncStorage and restores the user + JWT state. Exposes the
 * login, register, logout functions and the loading flag for the UI.
 *
 * @returns {{
 *   user: Object|null,
 *   login: (username: string, password: string) => Promise<{success: boolean, error?: string}>,
 *   register: (username: string, email: string, password: string) => Promise<{success: boolean, error?: string, autoLoggedIn?: boolean}>,
 *   logout: () => Promise<void>,
 *   loading: boolean
 * }}
 */
export const useAuth = () => {
  const [user, setUser]       = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((stored) => {
        if (!stored) return;
        const parsed = decryptData(stored);
        if (parsed && parsed.user && parsed.token) {
          setUser(parsed.user);
          setAuthToken(parsed.token);
        } else {
          AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      logout();
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  /**
   * Saves the encrypted session in AsyncStorage, sets the JWT token in
   * the api.js module and updates the React state with the user data.
   *
   * @param {Object} userData The user object returned by the server.
   * @param {string} token    The JWT token.
   * @returns {Promise<void>}
   */
  const persist = async (userData, token) => {
    await AsyncStorage.setItem(STORAGE_KEY, encryptData({ user: userData, token }));
    setAuthToken(token);
    setUser(userData);
  };

  /**
   * Sends credentials to POST /api/auth/login and, on success, persists
   * the session via persist(). Returns { success: true } or
   * { success: false, error: string } on failure (wrong credentials or network error).
   *
   * @param {string} username The username.
   * @param {string} password The password in plain text.
   * @returns {Promise<{success: boolean, error?: string}>}
   */
  const login = async (username, password) => {
    try {
      const res = await fetch(`${CONFIG.API_URL}/auth/login`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ username, password }),
      });

      if (res.ok) {
        const body = await res.json();
        if (!body.token || !body.user) {
          return {
            success: false,
            error: 'Server-ul nu a returnat token JWT.\nActualizează src/server.js la versiunea cu autentificare.',
          };
        }
        await persist(body.user, body.token);
        return { success: true };
      }

      let errMsg = 'Credențiale invalide';
      try {
        const errBody = await res.json();
        if (errBody.message) errMsg = errBody.message;
      } catch {}
      return { success: false, error: errMsg };

    } catch {
      return {
        success: false,
        error: `Eroare de conexiune.\nVerifică IP-ul în src/theme.js\n(${CONFIG.API_URL})`,
      };
    }
  };

  /**
   * Sends data to POST /api/auth/register. If the server also returns
   * a JWT token (registration with auto-login), persists the session directly.
   * Returns { success: true, autoLoggedIn?: true } or
   * { success: false, error: string } on failure.
   *
   * @param {string} username The desired username.
   * @param {string} email    The email address (optional).
   * @param {string} password The password in plain text (min 6 characters).
   * @returns {Promise<{success: boolean, error?: string, autoLoggedIn?: boolean}>}
   */
  const register = async (username, email, password) => {
    try {
      const res = await fetch(`${CONFIG.API_URL}/auth/register`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ username, email, password }),
      });

      if (res.ok) {
        const body = await res.json().catch(() => ({}));
        if (body.token && body.user) {
          await persist(body.user, body.token);
          return { success: true, autoLoggedIn: true };
        }
        return { success: true };
      }

      let errMsg = 'Eroare la înregistrare';
      try {
        const errBody = await res.json();
        if (errBody.message) errMsg = errBody.message;
      } catch {}
      return { success: false, error: errMsg };

    } catch {
      return {
        success: false,
        error: `Eroare de conexiune.\nVerifică IP-ul în src/theme.js\n(${CONFIG.API_URL})`,
      };
    }
  };

  /**
   * Logs out the user: removes the token from api.js, resets the user
   * state to null and removes the session from AsyncStorage.
   *
   * @returns {Promise<void>}
   */
  const logout = async () => {
    setAuthToken(null);
    setUser(null);
    await AsyncStorage.removeItem(STORAGE_KEY);
  };

  return { user, login, register, logout, loading };
};