/**
 * Shared session operations for MCP + CLI
 */

const fs = require('fs');

const { resolveProjectPath } = require('./utils');
const claude = require('./claude');
const codex = require('./codex');
const gemini = require('./gemini');
const cursorAgent = require('./cursor-agent');
const cowork = require('./cowork');
const claudeCodeDesktop = require('./claude-code-desktop');

// Folder-scoped CLIs require a folder; desktop surfaces can be queried
// folder-agnostically (newest across accounts/cwds) when no folder is given.
const FOLDER_SCOPED = ['claude', 'codex', 'gemini', 'cursor'];
const FOLDER_OPTIONAL = ['cowork', 'claude-code'];
const VALID_CLI_TYPES = [...FOLDER_SCOPED, ...FOLDER_OPTIONAL];

const INVALID_CLI_MSG =
  `Missing or invalid parameter: cli_type (must be one of: ${VALID_CLI_TYPES.join(', ')})`;

function validateCliType(cliType) {
  return VALID_CLI_TYPES.includes(cliType);
}

function resolveFolder(folderPath) {
  if (!folderPath) {
    return { error: 'Missing required parameter: folder_path' };
  }
  const resolved = resolveProjectPath(folderPath);
  if (resolved.error) {
    return { error: resolved.error };
  }
  return { targetDir: resolved.absolutePath };
}

function listSessionsForFolder(folderPath, cliType, limit = 5, opts = {}) {
  if (!validateCliType(cliType)) {
    return { error: INVALID_CLI_MSG };
  }

  const { account } = opts;
  const max = Number.isInteger(limit) && limit > 0 ? limit : 5;

  // Resolve folder. Required for folder-scoped CLIs, optional for desktop surfaces.
  let targetDir = null;
  if (folderPath || FOLDER_SCOPED.includes(cliType)) {
    const resolved = resolveFolder(folderPath);
    if (resolved.error) return { error: resolved.error };
    targetDir = resolved.targetDir;
  }

  let result;
  switch (cliType) {
  case 'claude':
    result = claude.listSessionsFromFolder(targetDir, max);
    break;
  case 'codex':
    result = codex.listSessionsFromFolder(targetDir, max);
    break;
  case 'gemini':
    result = gemini.listSessionsFromFolder(targetDir, max);
    break;
  case 'cursor':
    result = cursorAgent.listSessionsFromFolder(targetDir, max);
    break;
  case 'cowork':
    result = targetDir
      ? cowork.listSessionsFromFolder(targetDir, max, { account })
      : cowork.listSessions({ account, limit: max });
    break;
  case 'claude-code':
    result = targetDir
      ? claudeCodeDesktop.listSessionsFromFolder(targetDir, max, { account })
      : claudeCodeDesktop.listSessions({ account, limit: max });
    break;
  default:
    result = { error: `Unknown cli_type: ${cliType}` };
  }

  if (result?.error) {
    return { error: result.error };
  }

  const sessions = result?.sessions || [];
  return { sessions, targetDir: targetDir || '(all folders)' };
}

function getSessionForFolder(folderPath, cliType, sessionId = null, opts = {}) {
  if (!validateCliType(cliType)) {
    return { error: INVALID_CLI_MSG };
  }

  const { account } = opts;

  let targetDir = null;
  if (folderPath || FOLDER_SCOPED.includes(cliType)) {
    const resolved = resolveFolder(folderPath);
    if (resolved.error) return { error: resolved.error };
    targetDir = resolved.targetDir;
  }

  if (sessionId && !fs.existsSync(sessionId)) {
    return { error: `Session not found: ${sessionId}` };
  }

  let res;
  switch (cliType) {
  case 'claude':
    res = sessionId ? claude.readSessionFromFile(sessionId, targetDir) : claude.readSessionFromFolder(targetDir);
    break;
  case 'codex':
    res = sessionId ? codex.readSessionFromFile(sessionId, targetDir) : codex.readSessionFromFolder(targetDir);
    break;
  case 'gemini':
    res = sessionId ? gemini.readSessionFromFile(sessionId, targetDir) : gemini.readSessionFromFolder(targetDir);
    break;
  case 'cursor':
    res = sessionId ? cursorAgent.readSessionFromFile(sessionId, targetDir) : cursorAgent.readSessionFromFolder(targetDir);
    break;
  case 'cowork':
    if (sessionId) res = cowork.readSessionFromFile(sessionId);
    else res = targetDir ? cowork.readSessionFromFolder(targetDir, { account }) : cowork.readSession({ account });
    break;
  case 'claude-code':
    if (sessionId) res = claudeCodeDesktop.readSessionFromFile(sessionId);
    else res = targetDir ? claudeCodeDesktop.readSessionFromFolder(targetDir, { account }) : claudeCodeDesktop.readSession({ account });
    break;
  default:
    return { error: `Unknown cli_type: ${cliType}` };
  }

  return { result: res, targetDir: targetDir || '(all folders)' };
}

module.exports = {
  listSessionsForFolder,
  getSessionForFolder,
  validateCliType,
  VALID_CLI_TYPES,
};
