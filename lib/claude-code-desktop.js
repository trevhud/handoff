/**
 * Claude Code (desktop) session index
 *
 * The Claude desktop app's Code surface stores only session metadata locally:
 *   <account-root>/claude-code-sessions/<org>/<user>/local_<uuid>.json
 * with { cliSessionId, cwd, title, lastActivityAt, ... }. The actual transcript
 * is written to the shared Claude Code store, where lib/claude.js already reads
 * it: ~/.claude/projects/<projectKey(cwd)>/<cliSessionId>.jsonl
 *
 * This adapter provides a desktop-centric, recency-ranked view of Code sessions
 * across ALL cwds and both accounts, resolving each to its transcript for the
 * actual messages. It complements the cwd-scoped get_claude_session reader.
 */

const fs = require('fs');
const path = require('path');
const { renderMarkdown, buildPreview, toDisplayPath } = require('./utils');
const claude = require('./claude');
const { enumerateSurfaceSessions, accountLabel, toEpochMs } = require('./claude-app');

const RESOURCE_URI = 'handoff://claude-code-last-session';
const SURFACE_DIR = 'claude-code-sessions';

/**
 * Resolve the Claude Code transcript for a desktop Code session.
 * @returns {string|null} transcript path if it exists on disk
 */
function resolveTranscript(cwd, cliSessionId) {
  if (!cwd || !cliSessionId) return null;
  const { path: projectDir } = claude.locateProjectDir(cwd);
  const transcript = path.join(projectDir, `${cliSessionId}.jsonl`);
  return fs.existsSync(transcript) ? transcript : null;
}

/**
 * Map a Code metadata file to a session record, or null if its transcript
 * isn't on disk yet.
 *
 * Desktop Code stores metadata before (and sometimes without) the transcript
 * the CLI engine writes to ~/.claude/projects — e.g. an in-progress session or
 * an unrun scheduled task. Such records can't be rendered or retrieved by id,
 * so we drop them, mirroring cowork.js which skips sessions with no audit log.
 * This keeps every listed session selectable and prevents readSession() from
 * dead-ending on a placeholder when an older, readable session exists.
 */
function parseSession(json, _file, _root) {
  const cwd = json.cwd || '';
  const transcript = resolveTranscript(cwd, json.cliSessionId);
  if (!transcript) return null;
  return {
    id: transcript,
    path: transcript,
    transcript,
    sessionId: json.sessionId || '',
    cliSessionId: json.cliSessionId || '',
    cwd,
    title: json.title || 'Untitled Code session',
    mtimeMs: toEpochMs(json.lastActivityAt),
    meta: json,
  };
}

function listRecords({ account } = {}) {
  return enumerateSurfaceSessions(SURFACE_DIR, parseSession, { account });
}

/**
 * Render a desktop Code session as handoff markdown by reading its transcript.
 * Records always carry a resolved transcript (see parseSession).
 */
function renderRecord(record) {
  const label = `${record.title} [${accountLabel(record.meta, record.account)}]`;
  const messages = claude.extractMessages(record.transcript);
  return renderMarkdown('Claude Code (desktop)', label, record.transcript, messages);
}

/**
 * Read the latest desktop Code session (optionally for a single account).
 */
function readSession(opts = {}) {
  const records = listRecords(opts);
  if (!records.length) {
    return {
      placeholder: true,
      uri: RESOURCE_URI,
      text: 'No Claude Code (desktop) sessions found.',
    };
  }

  return {
    uri: RESOURCE_URI,
    mimeType: 'text/markdown',
    name: 'handoff – Claude Code (desktop) last session',
    description: 'Latest Claude Code session started from the desktop app, resolved to its transcript.',
    text: renderRecord(records[0]),
  };
}

/**
 * Read a desktop Code session from a specific transcript path.
 */
function readSessionFromFile(transcript) {
  if (!fs.existsSync(transcript)) {
    return { placeholder: true, text: `Claude Code transcript not found: ${toDisplayPath(transcript)}` };
  }
  const messages = claude.extractMessages(transcript);
  return { text: renderMarkdown('Claude Code (desktop)', toDisplayPath(transcript), transcript, messages) };
}

/**
 * Read the latest desktop Code session whose cwd matches targetDir.
 */
function readSessionFromFolder(targetDir, opts = {}) {
  const match = listRecords(opts).find(r => r.cwd === targetDir);
  if (!match) {
    return { placeholder: true, text: `No Claude Code (desktop) session found for cwd: ${targetDir}` };
  }
  return { text: renderRecord(match) };
}

function toListEntry(record) {
  const messages = claude.extractMessages(record.transcript);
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
 * List recent desktop Code sessions across accounts (folder-agnostic).
 */
function listSessions({ account, limit = 5 } = {}) {
  const max = Number.isInteger(limit) && limit > 0 ? limit : 5;
  const sessions = listRecords({ account }).slice(0, max).map(toListEntry);
  return { sessions };
}

/**
 * List recent desktop Code sessions whose cwd matches targetDir.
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
  resolveTranscript,
};
