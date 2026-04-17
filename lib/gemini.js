/**
 * Gemini CLI session extraction
 * Reads sessions from ~/.gemini/tmp/<projectHash>/chats/
 * where projectHash = sha256(cwd) used by Gemini CLI.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { listFilesRecursive, buildResource, toDisplayPath, buildPreview } = require('./utils');

const RESOURCE_URI = 'handoff://gemini-last-session';

/**
 * Compute Gemini project hash from directory (matches Gemini CLI behavior)
 */
function projectHashFromDir(dir) {
  const abs = path.resolve(dir);
  return crypto.createHash('sha256').update(abs).digest('hex');
}

/**
 * Find the latest Gemini session file for a given cwd
 */
function findLatestSessionFile(cwd) {
  const hash = projectHashFromDir(cwd);
  const root = path.join(os.homedir(), '.gemini', 'tmp', hash, 'chats');
  const files = listFilesRecursive(root, '.json');

  let latest = null;
  for (const file of files) {
    try {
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
 * List Gemini session files for a given cwd
 */
function listSessionFilesForCwd(cwd) {
  const hash = projectHashFromDir(cwd);
  const root = path.join(os.homedir(), '.gemini', 'tmp', hash, 'chats');
  const files = listFilesRecursive(root, '.json');
  return files
    .map(file => {
      const stat = fs.statSync(file);
      return { file, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Extract messages from a Gemini session file
 */
function extractMessages(sessionFile) {
  const content = fs.readFileSync(sessionFile, 'utf8');
  const session = JSON.parse(content);
  const messages = [];

  if (!Array.isArray(session.messages)) return messages;

  for (const msg of session.messages) {
    let role = msg.type;
    if (role === 'gemini' || role === 'model') role = 'assistant';
    if (!['user', 'assistant'].includes(role)) continue;

    const text = msg.content;
    if (!text) continue;

    messages.push({
      role,
      time: msg.timestamp || '',
      text,
    });
  }
  return messages;
}

/**
 * Read the latest Gemini session
 */
function readSession() {
  const cwd = process.cwd();
  const sessionFile = findLatestSessionFile(cwd);

  if (!sessionFile) {
    const hash = projectHashFromDir(cwd);
    const expected = path.join(os.homedir(), '.gemini', 'tmp', hash, 'chats');
    return {
      placeholder: true,
      uri: RESOURCE_URI,
      text: `No Gemini history found for cwd.\nLooked in: ${expected}\nEnsure a recent Gemini CLI session was run from ${cwd}.`,
    };
  }

  const messages = extractMessages(sessionFile);
  return buildResource({
    uri: RESOURCE_URI,
    agentLabel: 'Gemini CLI',
    description: 'Latest Gemini CLI session from ~/.gemini/tmp for the current cwd.',
    projectDir: cwd,
    sessionFile,
    messages,
  });
}

/**
 * Read Gemini session from a specific file
 */
function readSessionFromFile(sessionFile, targetDir) {
  const messages = extractMessages(sessionFile);
  const rel = toDisplayPath(sessionFile);
  const markdown = [
    `# Gemini CLI: session (requested for ${targetDir})`,
    '',
    `**Requested source:** \`${targetDir}\``,
    '',
    '### Handoff Prompt',
    'You are picking up context from a Gemini session. Use the conversation below as prior context.',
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
 * Read Gemini session from a specific folder
 */
function readSessionFromFolder(targetDir) {
  const sessionFile = findLatestSessionFile(targetDir);

  if (!sessionFile) {
    return {
      placeholder: true,
      text: `No Gemini history found for folder: ${targetDir}\nEnsure a Gemini CLI session was run from that directory.`,
    };
  }

  return readSessionFromFile(sessionFile, targetDir);
}

/**
 * List recent Gemini sessions for a specific folder
 */
function listSessionsFromFolder(targetDir, limit = 5) {
  const files = listSessionFilesForCwd(targetDir).slice(0, Math.max(1, limit));
  if (!files.length) {
    return { error: `No Gemini history found for folder: ${targetDir}\nEnsure a Gemini CLI session was run from that directory.` };
  }

  const sessions = files.map(entry => {
    const messages = extractMessages(entry.file);
    return {
      id: entry.file,
      path: entry.file,
      mtimeMs: entry.mtimeMs,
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
