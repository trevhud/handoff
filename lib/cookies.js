/**
 * Cookie extraction utilities for Electron/Chromium apps
 * Extracts and decrypts cookies from desktop apps like Claude Desktop and ChatGPT
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const crypto = require('crypto');

const { log } = require('./utils');

/**
 * Known Electron app cookie database locations on macOS
 */
const COOKIE_PATHS = {
  claude: path.join(os.homedir(), 'Library/Application Support/Claude/Cookies'),
  'claude-personal': path.join(os.homedir(), 'Library/Application Support/Claude-Personal/Cookies'),
  chatgpt: path.join(os.homedir(), 'Library/Application Support/com.openai.chat/Cookies'),
};

/**
 * Check if we're on macOS (only platform supported for now)
 */
function isMacOS() {
  return process.platform === 'darwin';
}

/**
 * Get the decryption key from macOS Keychain for a given app
 * @param {string} serviceName - The Keychain service name (e.g., "Claude Safe Storage")
 */
function getDecryptionKey(serviceName) {
  if (!isMacOS()) {
    throw new Error('Cookie decryption is only supported on macOS');
  }

  try {
    // Use security command to get password from Keychain
    // This will prompt user for permission on first use
    const result = execSync(
      `security find-generic-password -s "${serviceName}" -w`,
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
    ).trim();
    return result;
  } catch (err) {
    log(`Failed to get decryption key for ${serviceName}:`, err.message);
    return null;
  }
}

/**
 * Decrypt a Chromium encrypted cookie value
 * On macOS, v10/v11 cookies use AES-128-CBC with IV of 16 space characters
 * @param {Buffer} encryptedValue - The encrypted cookie value
 * @param {string} password - The decryption password from Keychain
 */
function decryptCookie(encryptedValue, password) {
  if (!encryptedValue || encryptedValue.length < 3) {
    return null;
  }

  // Check for 'v10' or 'v11' prefix (Chromium encryption marker)
  const prefix = encryptedValue.slice(0, 3).toString('utf8');
  if (prefix !== 'v10' && prefix !== 'v11') {
    // Not encrypted, return as-is
    return encryptedValue.toString('utf8');
  }

  try {
    // Derive key using PBKDF2 (same as Chrome on macOS)
    const salt = 'saltysalt';
    const iterations = 1003;
    const keyLength = 16;
    const key = crypto.pbkdf2Sync(password, salt, iterations, keyLength, 'sha1');

    // Data after the 'v10'/'v11' prefix
    const encryptedData = encryptedValue.slice(3);

    // On macOS, Chromium uses AES-128-CBC with IV of 16 space characters
    const iv = Buffer.from(' '.repeat(16), 'binary');

    // Decrypt with manual padding removal
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
    decipher.setAutoPadding(false);

    let decrypted = decipher.update(encryptedData);
    decrypted = Buffer.concat([decrypted, decipher.final()]);

    // Remove PKCS#7 padding
    const padding = decrypted[decrypted.length - 1];
    if (padding && padding <= 16) {
      decrypted = decrypted.slice(0, decrypted.length - padding);
    }

    // Chrome 130+ (database version ≥24) prepends a 32-byte SHA256 hash of the domain
    // We need to strip this prefix to get the actual cookie value
    if (decrypted.length > 32) {
      // Check if first 32 bytes look like random hash (high entropy, non-printable)
      const possibleHash = decrypted.slice(0, 32);
      const hasNonPrintable = possibleHash.some((b) => b < 32 || b > 126);
      if (hasNonPrintable) {
        decrypted = decrypted.slice(32);
      }
    }

    return decrypted.toString('utf8');
  } catch (err) {
    log('Cookie decryption failed:', err.message);
    return null;
  }
}

/**
 * Read cookies from an Electron app's SQLite database
 * Uses sqlite3 command-line tool to avoid native dependencies
 * @param {string} appName - App name ('claude' or 'chatgpt')
 * @param {string} domain - Domain to filter cookies (e.g., '.claude.ai')
 * @returns {Object} - Object with cookie names as keys and values
 */
function readCookies(appName, domain) {
  if (!isMacOS()) {
    return { error: 'Cookie extraction is only supported on macOS' };
  }

  const cookiePath = COOKIE_PATHS[appName];
  if (!cookiePath || !fs.existsSync(cookiePath)) {
    return { error: `Cookie database not found for ${appName}. Is the app installed?` };
  }

  const serviceNames = {
    claude: 'Claude Safe Storage',
    // Both desktop apps share CFBundleName "Claude", so Electron's safeStorage
    // stores the cookie-encryption key under the same Keychain service for the
    // personal install too — only the cookie database differs.
    'claude-personal': 'Claude Safe Storage',
    chatgpt: 'ChatGPT Safe Storage',
  };
  const serviceName = serviceNames[appName];

  const decryptionKey = getDecryptionKey(serviceName);
  if (!decryptionKey) {
    return { error: `Could not get decryption key from Keychain for ${appName}` };
  }

  try {
    // Copy database to avoid lock issues
    const tmpDb = path.join(os.tmpdir(), `handoff-${appName}-cookies-${Date.now()}.db`);
    fs.copyFileSync(cookiePath, tmpDb);

    // Get list of cookie names first
    const namesQuery = `SELECT name FROM cookies WHERE host_key LIKE '%${domain}%'`;
    const namesResult = execSync(`sqlite3 "${tmpDb}" "${namesQuery}"`, {
      encoding: 'utf8',
    });
    const cookieNames = namesResult.trim().split('\n').filter(Boolean);

    const cookies = {};

    for (const name of cookieNames) {
      try {
        // Get encrypted value as hex for each cookie
        const valueQuery = `SELECT hex(encrypted_value) FROM cookies WHERE name='${name}' AND host_key LIKE '%${domain}%' LIMIT 1`;
        const hexValue = execSync(`sqlite3 "${tmpDb}" "${valueQuery}"`, {
          encoding: 'utf8',
        }).trim();

        if (hexValue) {
          const encryptedValue = Buffer.from(hexValue, 'hex');
          const decryptedValue = decryptCookie(encryptedValue, decryptionKey);
          if (decryptedValue) {
            cookies[name] = decryptedValue;
          }
        }
      } catch {}
    }

    // Clean up
    try { fs.unlinkSync(tmpDb); } catch {}

    return { cookies };
  } catch (err) {
    log('Error reading cookies:', err.message);
    return { error: `Failed to read cookies: ${err.message}` };
  }
}

/**
 * Format cookies as a Cookie header string
 */
function formatCookieHeader(cookies) {
  return Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

module.exports = {
  COOKIE_PATHS,
  isMacOS,
  readCookies,
  formatCookieHeader,
};
