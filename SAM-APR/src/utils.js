/**
 * @fileoverview AES-CBC encryption/decryption utilities for screening data
 * in the SAM-APR application. The encryption key is derived from
 * APP_SECRET (environment variable) concatenated with the username,
 * truncated/padded to 32 bytes. The IV (16 bytes) is randomly generated
 * at each encryption and prepended to the result blob.
 * @author Farcas Alexandru
 */

import aesjs from 'aes-js';

const APP_SECRET = process.env.EXPO_PUBLIC_APP_SECRET;
/**
 * Generates an array of random bytes using Math.random().
 * Used internally for generating the AES IV.
 *
 * @param {number} length The number of bytes to generate.
 * @returns {Uint8Array} Array with random values in the range [0, 255].
 */
const getRandomBytes = (length) => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
};

/**
 * Derives the 32-byte AES key from APP_SECRET + username.
 * The concatenation is truncated to 32 characters or padded with '0' if
 * shorter. The result is converted to a UTF-8 byte array.
 *
 * @param {string} [username=''] The current user's username.
 * @returns {number[]} Array of 32 bytes representing the AES-256 key.
 */
const getKeyBytes = (username = '') => {
  const combined = (APP_SECRET + username).slice(0, 32).padEnd(32, '0');
  return Array.from(aesjs.utils.utf8.toBytes(combined));
};

/**
 * Encrypts a JavaScript object using AES-256-CBC with PKCS7 padding.
 * Serializes the object as JSON, generates a random 16-byte IV,
 * encrypts and returns a base64 string with the format: [IV(16B)][ciphertext].
 *
 * @param {Object} data     The object to encrypt (e.g. a screening result).
 * @param {string} [username=''] The username used for key derivation.
 * @returns {string} Base64 string containing IV + encrypted data.
 * @throws {Error} If encryption fails (e.g. invalid data).
 */
export const encryptData = (data, username = '') => {
  try {
    const keyBytes = getKeyBytes(username);
    const ivBytes  = Array.from(getRandomBytes(16));

    const textBytes   = aesjs.utils.utf8.toBytes(JSON.stringify(data));
    const paddedBytes = aesjs.padding.pkcs7.pad(textBytes);

    const aesCbc         = new aesjs.ModeOfOperation.cbc(keyBytes, ivBytes);
    const encryptedBytes = aesCbc.encrypt(paddedBytes);

    const combined = new Uint8Array(16 + encryptedBytes.length);
    combined.set(ivBytes, 0);
    combined.set(encryptedBytes, 16);

    return btoa(String.fromCharCode(...combined));
  } catch (e) {
    console.error('[encryptData] Eroare:', e);
    throw e;
  }
};

/**
 * Decrypts a base64 string produced by encryptData(). Extracts the IV from
 * the first 16 bytes, decrypts with AES-256-CBC, removes the PKCS7 padding
 * and parses the resulting JSON.
 *
 * @param {string|null} encrypted Base64 string [IV(16B)][ciphertext] or null.
 * @param {string} [username=''] The username used for key derivation.
 * @returns {Object|null} The decrypted object or null if data is invalid
 *   or the key is wrong.
 */
export const decryptData = (encrypted, username = '') => {
  if (!encrypted) return null;
  try {
    const combined       = Uint8Array.from(atob(encrypted), c => c.charCodeAt(0));
    const ivBytes        = Array.from(combined.slice(0, 16));
    const encryptedBytes = combined.slice(16);

    const keyBytes       = getKeyBytes(username);
    const aesCbc         = new aesjs.ModeOfOperation.cbc(keyBytes, ivBytes);
    const decryptedBytes = aesjs.padding.pkcs7.strip(aesCbc.decrypt(encryptedBytes));

    return JSON.parse(aesjs.utils.utf8.fromBytes(decryptedBytes));
  } catch (e) {
    console.error('Eroare (cheie greșită sau date corupte):', e);
    return null;
  }
};