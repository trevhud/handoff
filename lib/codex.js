/**
 * Codex CLI session extraction
 * Reads sessions from ~/.codex/sessions/
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { listFilesRecursive, buildResource, toDisplayPath, buildPreview } = require('./utils');

const RESOURCE_URI = 'handoff://codex-last-session';

/**
 * Normalize Codex message content parts to text
 */
function normalizeContent(parts) {
  if (!Array.isArray(parts)) return '';
  return parts
    .map(part => {
      if (['text', 'input_text', 'markdown'].includes(part.type) && part.text) return part.text;
      if (part.type === 'tool_call') return `[tool:${part.name || 'call'}]`;
      if (part.type === 'tool_result') return `[tool_result:${part.name || ''}]`;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Find the latest Codex session file matching a given cwd
 */
function findLatestSessionFile(cwd) {
  const root = path.join(os.homedir(), '.codex', 'sessions');
  const files = listFilesRecursive(root, '.jsonl');

  let latest = null;
  for (const file of files) {
    try {
      const firstLine = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)[0];
      if (!firstLine) continue;
      const rec = JSON.parse(firstLine);
      const recCwd = rec?.payload?.cwd;
      if (rec?.type !== 'session_meta' || recCwd !== cwd) continue;
      const stat = fs.statSync(file);
      if (!latest || stat.mtimeMs > latest.mtimeMs) {
        latest = { file, mtimeMs: stat.mtimeMs };
      }
    } catch {
      continue;
    }
  }
  return latest?.file || null;
}

/**
 * List Codex session files matching a given cwd
 */
function listSessionFilesForCwd(cwd) {
  const root = path.join(os.homedir(), '.codex', 'sessions');
  const files = listFilesRecursive(root, '.jsonl');
  const matches = [];

  for (const file of files) {
    try {
      const firstLine = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)[0];
      if (!firstLine) continue;
      const rec = JSON.parse(firstLine);
      const recCwd = rec?.payload?.cwd;
      if (rec?.type !== 'session_meta' || recCwd !== cwd) continue;
      const stat = fs.statSync(file);
      matches.push({ file, mtimeMs: stat.mtimeMs, projectDir: recCwd });
    } catch {
      continue;
    }
  }

  return matches.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Extract messages from a Codex session file
 */
function extractMessages(sessionFile) {
  const lines = fs.readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean);
  const messages = [];

  for (const line of lines) {
    try {
      const rec = JSON.parse(line);
      const payload = rec?.payload;
      if (payload?.type !== 'message') continue;
      const role = payload.role;
      if (!['user', 'assistant'].includes(role)) continue;
      const text = normalizeContent(payload.content);
      if (!text) continue;
      messages.push({
        role,
        time: rec.timestamp || payload?.timestamp || '',
        text,
      });
    } catch {
      continue;
    }
  }
  return messages;
}

/**
 * Read the latest Codex session for the current project
 */
function readSession() {
  const cwd = process.cwd();
  const sessionFile = findLatestSessionFile(cwd);

  if (!sessionFile) {
    const expected = path.join(os.homedir(), '.codex', 'sessions');
    return {
      placeholder: true,
      uri: RESOURCE_URI,
      text: `No Codex history found for cwd.\nLooked in: ${expected}\nEnsure a recent Codex CLI session was run from ${cwd}.`,
    };
  }

  const messages = extractMessages(sessionFile);
  return buildResource({
    uri: RESOURCE_URI,
    agentLabel: 'Codex CLI',
    description: 'Latest Codex CLI session from ~/.codex/sessions matching the current cwd.',
    projectDir: cwd,
    sessionFile,
    messages,
  });
}

/**
 * Read Codex session from a specific file
 */
function readSessionFromFile(sessionFile, targetDir) {
  const messages = extractMessages(sessionFile);
  const rel = toDisplayPath(sessionFile);
  const markdown = [
    `# Codex CLI: session from ${targetDir}`,
    '',
    `**Source project:** \`${targetDir}\``,
    '',
    '### Handoff Prompt',
    'You are picking up context from a different project. Use the conversation below as prior context.',
    '',
    `Source file: \`${rel}\``,
    `Messages shown: ${messages.length}`,
    '',
  ];

  for (const msg of messages) {
    const prefix = msg.role === 'user' ? 'User' : 'Assistant';
    const time = msg.time ? ` (${msg.time})` : '';
    markdown.push(`## ${prefix}${time}`);
    markdown.push('');
    markdown.push(msg.text.trim());
    markdown.push('');
  }

  return { text: markdown.join('\n') };
}

/**
 * Read Codex session from a specific folder
 */
function readSessionFromFolder(targetDir) {
  const sessionFile = findLatestSessionFile(targetDir);

  if (!sessionFile) {
    return {
      placeholder: true,
      text: `No Codex history found for folder: ${targetDir}\nEnsure a Codex CLI session was run from that directory.`,
    };
  }

  return readSessionFromFile(sessionFile, targetDir);
}

/**
 * List recent Codex sessions for a specific folder
 */
function listSessionsFromFolder(targetDir, limit = 5) {
  const files = listSessionFilesForCwd(targetDir).slice(0, Math.max(1, limit));
  if (!files.length) {
    return { error: `No Codex history found for folder: ${targetDir}\nEnsure a Codex CLI session was run from that directory.` };
  }

  const sessions = files.map(entry => {
    const messages = extractMessages(entry.file);
    return {
      id: entry.file,
      path: entry.file,
      mtimeMs: entry.mtimeMs,
      projectDir: entry.projectDir,
      messageCount: messages.length,
      lastUserPreview: buildPreview(messages, 160, 'user', 'last'),
      lastAssistantPreview: buildPreview(messages, 160, 'assistant', 'last'),
    };
  });

  return { sessions };
}

module.exports = {
  RESOURCE_URI,
  readSession,
  readSessionFromFolder,
  readSessionFromFile,
  listSessionsFromFolder,
  extractMessages,
  findLatestSessionFile,
  listSessionFilesForCwd,
};
