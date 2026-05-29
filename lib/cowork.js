/**
 * Claude Cowork session extraction
 *
 * Reads the local agent-mode (Cowork) audit logs written by the Claude desktop
 * app. Each session is a metadata file plus a conversation directory:
 *   <account-root>/local-agent-mode-sessions/<org>/<user>/local_<uuid>.json
 *   <account-root>/local-agent-mode-sessions/<org>/<user>/local_<uuid>/audit.jsonl
 *
 * The audit log uses the same per-line message shape as Claude Code transcripts
 * (`message.role` + `message.content[]`), so message parsing is reused from
 * lib/claude.js. Sessions span both the work and personal accounts.
 */

const fs = require('fs');
const path = require('path');
const { renderMarkdown, buildPreview, toDisplayPath } = require('./utils');
const { normalizeContent } = require('./claude');
const { enumerateSurfaceSessions, accountLabel, toEpochMs } = require('./claude-app');

const RESOURCE_URI = 'handoff://claude-cowork-last-session';
const SURFACE_DIR = 'local-agent-mode-sessions';

/**
 * Map a Cowork metadata file to a session record (or null if it has no audit log).
 */
function parseSession(json, file, _root) {
  const dir = path.dirname(file);
  const stem = path.basename(file, '.json'); // local_<uuid>
  const auditPath = path.join(dir, stem, 'audit.jsonl');
  if (!fs.existsSync(auditPath)) return null;

  return {
    id: auditPath,
    path: auditPath,
    auditPath,
    sessionId: json.sessionId || stem,
    title: json.title || 'Untitled Cowork session',
    cwd: json.cwd || '',
    mtimeMs: toEpochMs(json.lastActivityAt),
    meta: json,
  };
}

/**
 * Return Cowork session records (newest first), optionally filtered by account.
 */
function listRecords({ account } = {}) {
  return enumerateSurfaceSessions(SURFACE_DIR, parseSession, { account });
}

/**
 * Extract messages from a Cowork audit.jsonl file.
 */
function extractMessages(auditFile) {
  const lines = fs.readFileSync(auditFile, 'utf8').split('\n').filter(Boolean);
  const messages = [];

  for (const line of lines) {
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const role = rec?.message?.role || rec?.type;
    if (!['user', 'assistant'].includes(role)) continue;
    const text = normalizeContent(rec.message?.content);
    if (!text) continue;
    const ts = rec._audit_timestamp || rec.timestamp;
    const time = typeof ts === 'number' ? new Date(ts).toISOString() : (ts || '');
    messages.push({ role, time, text });
  }
  return messages;
}

/**
 * Render a session record's audit log as handoff markdown.
 */
function renderRecord(record) {
  const messages = extractMessages(record.auditPath);
  const label = `${record.title} [${accountLabel(record.meta, record.account)}]`;
  return renderMarkdown('Claude Cowork', label, record.auditPath, messages);
}

/**
 * Read the latest Cowork session (optionally for a single account).
 */
function readSession(opts = {}) {
  const records = listRecords(opts);
  if (!records.length) {
    return {
      placeholder: true,
      uri: RESOURCE_URI,
      text: 'No Claude Cowork sessions found.',
    };
  }

  return {
    uri: RESOURCE_URI,
    mimeType: 'text/markdown',
    name: 'handoff – Claude Cowork last session',
    description: 'Latest Claude Cowork (agent mode) session from the desktop app.',
    text: renderRecord(records[0]),
  };
}

/**
 * Read a Cowork session from a specific audit.jsonl path.
 */
function readSessionFromFile(auditFile) {
  if (!fs.existsSync(auditFile)) {
    return { placeholder: true, text: `Cowork audit log not found: ${toDisplayPath(auditFile)}` };
  }
  const messages = extractMessages(auditFile);
  return { text: renderMarkdown('Claude Cowork', toDisplayPath(auditFile), auditFile, messages) };
}

/**
 * Read the latest Cowork session whose sandbox cwd matches targetDir.
 */
function readSessionFromFolder(targetDir, opts = {}) {
  const match = listRecords(opts).find(r => r.cwd === targetDir);
  if (!match) {
    return { placeholder: true, text: `No Claude Cowork session found for cwd: ${targetDir}` };
  }
  return { text: renderRecord(match) };
}

/**
 * Shape a record into the session-list entry consumed by the CLI/MCP.
 */
function toListEntry(record) {
  const messages = extractMessages(record.auditPath);
  return {
    id: record.id,
    path: record.path,
    mtimeMs: record.mtimeMs,
    projectDir: `${record.cwd || '(no cwd)'} — ${accountLabel(record.meta, record.account)}`,
    title: record.title,
    account: record.account,
    messageCount: messages.length,
    lastUserPreview: buildPreview(messages, 160, 'user', 'last'),
    lastAssistantPreview: buildPreview(messages, 160, 'assistant', 'last'),
  };
}

/**
 * List recent Cowork sessions across accounts (folder-agnostic).
 */
function listSessions({ account, limit = 5 } = {}) {
  const max = Number.isInteger(limit) && limit > 0 ? limit : 5;
  const sessions = listRecords({ account }).slice(0, max).map(toListEntry);
  return { sessions };
}

/**
 * List recent Cowork sessions whose sandbox cwd matches targetDir.
 */
function listSessionsFromFolder(targetDir, limit = 5, opts = {}) {
  const max = Number.isInteger(limit) && limit > 0 ? limit : 5;
  const sessions = listRecords(opts)
    .filter(r => r.cwd === targetDir)
    .slice(0, max)
    .map(toListEntry);
  return { sessions };
}

module.exports = {
  RESOURCE_URI,
  readSession,
  readSessionFromFile,
  readSessionFromFolder,
  listSessions,
  listSessionsFromFolder,
  extractMessages,
};
