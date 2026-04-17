/**
 * Shared session operations for MCP + CLI
 */

const fs = require('fs');

const { resolveProjectPath } = require('./utils');
const claude = require('./claude');
const codex = require('./codex');
const gemini = require('./gemini');
const cursorAgent = require('./cursor-agent');

function validateCliType(cliType) {
  return ['claude', 'codex', 'gemini', 'cursor'].includes(cliType);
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

function listSessionsForFolder(folderPath, cliType, limit = 5) {
  if (!validateCliType(cliType)) {
    return { error: 'Missing or invalid parameter: cli_type (must be claude, codex, gemini, or cursor)' };
  }

  const resolved = resolveFolder(folderPath);
  if (resolved.error) return { error: resolved.error };

  const targetDir = resolved.targetDir;
  const max = Number.isInteger(limit) && limit > 0 ? limit : 5;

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
  default:
    result = { error: `Unknown cli_type: ${cliType}` };
  }

  if (result?.error) {
    return { error: result.error };
  }

  const sessions = result?.sessions || [];
  return { sessions, targetDir };
}

function getSessionForFolder(folderPath, cliType, sessionId = null) {
  if (!validateCliType(cliType)) {
    return { error: 'Missing or invalid parameter: cli_type (must be claude, codex, gemini, or cursor)' };
  }

  const resolved = resolveFolder(folderPath);
  if (resolved.error) return { error: resolved.error };

  const targetDir = resolved.targetDir;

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
  default:
    return { error: `Unknown cli_type: ${cliType}` };
  }

  return { result: res, targetDir };
}

module.exports = {
  listSessionsForFolder,
  getSessionForFolder,
};
