/**
 * Claude desktop app account discovery
 *
 * The Claude desktop app stores per-surface session data under an application
 * support directory. A machine can have two installs side by side:
 *   - work     -> ~/Library/Application Support/Claude
 *   - personal -> ~/Library/Application Support/Claude-Personal
 *
 * The local surfaces (Cowork, Code) both live under these roots:
 *   <supportDir>/local-agent-mode-sessions/<org>/<user>/...   (Cowork)
 *   <supportDir>/claude-code-sessions/<org>/<user>/...        (Code)
 *
 * This module enumerates sessions across both accounts so the surface adapters
 * can stay account-agnostic.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { listFilesRecursive } = require('./utils');

const SUPPORT_BASE = path.join(os.homedir(), 'Library', 'Application Support');

// account -> support dir name. 'work' is the default install (Claude),
// 'personal' is the secondary install (Claude-Personal).
const ACCOUNT_DIRS = {
  work: 'Claude',
  personal: 'Claude-Personal',
};

const VALID_ACCOUNTS = Object.keys(ACCOUNT_DIRS);

/**
 * Throw on an unrecognized account alias. A null/undefined account means
 * "all accounts" and is allowed.
 */
function assertValidAccount(account) {
  if (account !== null && account !== undefined && !VALID_ACCOUNTS.includes(account)) {
    throw new Error(`Invalid account: ${account} (must be ${VALID_ACCOUNTS.join(' or ')})`);
  }
}

// Sidecar/cache files that live alongside real session metadata but are not
// sessions themselves. Skipped during enumeration.
const NON_SESSION_FILES = new Set([
  'cowork-clientdata-cache.json',
  'cowork-gb-cache.json',
  'artifacts.json',
  'scheduled-tasks.json',
]);

/**
 * Return the existing account roots, in 'work' then 'personal' order.
 * @returns {Array<{account: string, supportDir: string}>}
 */
function listAccountRoots() {
  const roots = [];
  for (const [account, dirName] of Object.entries(ACCOUNT_DIRS)) {
    const supportDir = path.join(SUPPORT_BASE, dirName);
    if (fs.existsSync(supportDir)) {
      roots.push({ account, supportDir });
    }
  }
  return roots;
}

/**
 * Enumerate sessions for a surface across one or both accounts.
 *
 * @param {string} subdir - surface directory, e.g. 'local-agent-mode-sessions'
 * @param {(json: object, file: string, root: object) => (object|null)} parse
 *   Maps a parsed metadata JSON to a session record (or null to skip it).
 *   The returned record is augmented with { account } and sorted by mtime.
 * @param {object} [opts]
 * @param {string} [opts.account] - restrict to 'work' or 'personal'
 * @returns {Array<object>} session records sorted by mtime (newest first)
 */
function enumerateSurfaceSessions(subdir, parse, opts = {}) {
  const { account } = opts;
  assertValidAccount(account);
  const roots = listAccountRoots().filter(r => !account || r.account === account);

  const records = [];
  for (const root of roots) {
    const surfaceDir = path.join(root.supportDir, subdir);
    if (!fs.existsSync(surfaceDir)) continue;

    for (const file of listFilesRecursive(surfaceDir, '.json')) {
      const base = path.basename(file);
      // Real session metadata is named `local_<uuid>.json`; skip caches and
      // the `skills-plugin` pseudo-org's bookkeeping files.
      if (NON_SESSION_FILES.has(base) || !base.startsWith('local_')) continue;
      if (file.split(path.sep).includes('skills-plugin')) continue;

      let json;
      try {
        json = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        continue;
      }

      const record = parse(json, file, root);
      if (!record) continue;
      records.push({ account: root.account, ...record });
    }
  }

  return records.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
}

/**
 * Coerce a metadata timestamp to epoch milliseconds for recency sorting.
 * Desktop metadata uses numeric epoch-ms today; this stays correct if a
 * surface ever emits an ISO-8601 string instead.
 */
function toEpochMs(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

/**
 * Human-friendly account label for a session, preferring the logged-in
 * email/name from metadata over the bare 'work'/'personal' alias.
 */
function accountLabel(meta, account) {
  const email = meta?.emailAddress;
  const name = meta?.accountName;
  if (email) return `${account} (${email})`;
  if (name) return `${account} (${name})`;
  return account;
}

module.exports = {
  ACCOUNT_DIRS,
  VALID_ACCOUNTS,
  assertValidAccount,
  listAccountRoots,
  enumerateSurfaceSessions,
  accountLabel,
  toEpochMs,
};
