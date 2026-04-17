/**
 * Cursor Agent session extraction
 * Reads sessions from ~/.cursor/chats/<workspace-hash>/<session-uuid>/store.db
 * where workspace-hash = MD5(workspace_path)
 * 
 * The SQLite database contains:
 * - meta table: JSON with agentId, latestRootBlobId, name, mode, createdAt
 * - blobs table: Content-addressable storage with JSON message blobs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { buildResource, toDisplayPath, buildPreview } = require('./utils');

const RESOURCE_URI = 'handoff://cursor-agent-last-session';

/**
 * Compute workspace hash from directory (MD5 of absolute path)
 */
function workspaceHashFromDir(dir) {
  const abs = path.resolve(dir);
  return crypto.createHash('md5').update(abs).digest('hex');
}

/**
 * Find the latest Cursor chat database for a given cwd
 */
function findLatestChatDb(cwd) {
  const hash = workspaceHashFromDir(cwd);
  const chatsDir = path.join(os.homedir(), '.cursor', 'chats', hash);

  if (!fs.existsSync(chatsDir)) {
    return null;
  }

  // List all session UUIDs
  const sessions = fs.readdirSync(chatsDir).filter(name => {
    const sessionPath = path.join(chatsDir, name);
    return fs.statSync(sessionPath).isDirectory();
  });

  if (!sessions.length) return null;

  // Find the most recently modified store.db
  let latest = null;
  for (const session of sessions) {
    const dbPath = path.join(chatsDir, session, 'store.db');
    if (!fs.existsSync(dbPath)) continue;

    try {
      const stat = fs.statSync(dbPath);
      if (!latest || stat.mtimeMs > latest.mtimeMs) {
        latest = { file: dbPath, mtimeMs: stat.mtimeMs, session };
      }
    } catch {
      continue;
    }
  }

  return latest?.file || null;
}

/**
 * List Cursor chat databases for a given cwd
 */
function listChatDbs(cwd) {
  const hash = workspaceHashFromDir(cwd);
  const chatsDir = path.join(os.homedir(), '.cursor', 'chats', hash);

  if (!fs.existsSync(chatsDir)) {
    return [];
  }

  const sessions = fs.readdirSync(chatsDir).filter(name => {
    const sessionPath = path.join(chatsDir, name);
    return fs.statSync(sessionPath).isDirectory();
  });

  return sessions
    .map(session => {
      const dbPath = path.join(chatsDir, session, 'store.db');
      if (!fs.existsSync(dbPath)) return null;
      const stat = fs.statSync(dbPath);
      return { file: dbPath, mtimeMs: stat.mtimeMs, session };
    })
    .filter(Boolean)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Extract the actual user query from Cursor's user message format
 * Cursor wraps user queries in XML-like tags: <user_query>...</user_query>
 */
function extractUserQuery(text) {
  if (!text) return '';

  // Handle array content (newer format)
  if (Array.isArray(text)) {
    const textParts = text
      .filter(p => p.type === 'text')
      .map(p => p.text)
      .join('\n');
    return extractUserQuery(textParts);
  }

  // Extract content from <user_query> tags if present
  const userQueryMatch = text.match(/<user_query>\s*([\s\S]*?)\s*<\/user_query>/);
  if (userQueryMatch) {
    return userQueryMatch[1].trim();
  }

  // If no user_query tags, strip system reminders and other tags
  const stripped = text
    .replace(/<system_reminder>[\s\S]*?<\/system_reminder>/g, '')
    .replace(/<attached_files>[\s\S]*?<\/attached_files>/g, '')
    .replace(/<user_info>[\s\S]*?<\/user_info>/g, '')
    .replace(/<project_layout>[\s\S]*?<\/project_layout>/g, '')
    .replace(/<git_status>[\s\S]*?<\/git_status>/g, '')
    .replace(/<rules>[\s\S]*?<\/rules>/g, '')
    .replace(/<mcp_instructions>[\s\S]*?<\/mcp_instructions>/g, '')
    .trim();

  return stripped || text;
}

/**
 * Extract assistant text from content (handles array format)
 */
function extractAssistantText(content) {
  if (!content) return '';

  if (Array.isArray(content)) {
    const textParts = content
      .filter(p => p.type === 'text')
      .map(p => p.text)
      .filter(Boolean);
    return textParts.join('\n');
  }

  return String(content);
}

/**
 * Extract messages from a Cursor chat SQLite database
 * Uses the sqlite3 command-line tool for simplicity
 */
function extractMessages(dbPath) {
  const { execSync } = require('child_process');
  const messages = [];

  try {
    // Get all blobs from the database
    const result = execSync(
      `sqlite3 "${dbPath}" "SELECT data FROM blobs"`,
      { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 },
    );

    const blobs = result.split('\n').filter(Boolean);

    for (const blobData of blobs) {
      try {
        // Try to parse as JSON
        if (!blobData.startsWith('{')) continue;

        const msg = JSON.parse(blobData);
        if (!msg.role) continue;

        // Skip system and tool messages
        if (msg.role === 'system' || msg.role === 'tool') continue;

        let text = '';
        if (msg.role === 'user') {
          text = extractUserQuery(msg.content || msg.text);
        } else if (msg.role === 'assistant') {
          text = extractAssistantText(msg.content || msg.text);
        }

        if (!text) continue;

        messages.push({
          role: msg.role,
          time: '', // Cursor doesn't store timestamps per message
          text,
        });
      } catch {
        continue;
      }
    }
  } catch {
    // sqlite3 command might not be available or db is locked
    return [];
  }

  return messages;
}

/**
 * Read the latest Cursor Agent session for the current project
 */
function readSession() {
  const cwd = process.cwd();
  const dbFile = findLatestChatDb(cwd);

  if (!dbFile) {
    const hash = workspaceHashFromDir(cwd);
    const expected = path.join(os.homedir(), '.cursor', 'chats', hash);
    return {
      placeholder: true,
      uri: RESOURCE_URI,
      text: `No Cursor Agent history found for cwd.\nLooked in: ${expected}\nEnsure a recent Cursor Agent session was run from ${cwd}.`,
    };
  }

  const messages = extractMessages(dbFile);
  if (!messages.length) {
    return {
      placeholder: true,
      uri: RESOURCE_URI,
      text: `Found Cursor database but could not extract messages.\nDatabase: ${dbFile}`,
    };
  }

  return buildResource({
    uri: RESOURCE_URI,
    agentLabel: 'Cursor Agent',
    description: 'Latest Cursor Agent session from ~/.cursor/chats for the current project.',
    projectDir: cwd,
    sessionFile: dbFile,
    messages,
  });
}

/**
 * Read Cursor Agent session from a specific file
 */
function readSessionFromFile(dbFile, targetDir) {
  const messages = extractMessages(dbFile);
  if (!messages.length) {
    return {
      placeholder: true,
      text: `Found Cursor database but could not extract messages.\nDatabase: ${dbFile}`,
    };
  }

  const rel = toDisplayPath(dbFile);
  const markdown = [
    `# Cursor Agent: session (requested for ${targetDir})`,
    '',
    `**Requested source:** \`${targetDir}\``,
    '',
    '### Handoff Prompt',
    'You are picking up context from a Cursor Agent session. Use the conversation below as prior context.',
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
 * Read Cursor Agent session from a specific folder
 */
function readSessionFromFolder(targetDir) {
  const dbFile = findLatestChatDb(targetDir);

  if (!dbFile) {
    const hash = workspaceHashFromDir(targetDir);
    const expected = path.join(os.homedir(), '.cursor', 'chats', hash);
    return {
      placeholder: true,
      text: `No Cursor Agent history found for folder: ${targetDir}\nLooked in: ${expected}\nEnsure a Cursor Agent session was run from that directory.`,
    };
  }

  return readSessionFromFile(dbFile, targetDir);
}

/**
 * List recent Cursor Agent sessions for a specific folder
 */
function listSessionsFromFolder(targetDir, limit = 5) {
  const files = listChatDbs(targetDir).slice(0, Math.max(1, limit));
  if (!files.length) {
    const hash = workspaceHashFromDir(targetDir);
    const expected = path.join(os.homedir(), '.cursor', 'chats', hash);
    return { error: `No Cursor Agent history found for folder: ${targetDir}\nLooked in: ${expected}\nEnsure a Cursor Agent session was run from that directory.` };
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
      sessionId: entry.session,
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
  findLatestChatDb,
  listChatDbs,
  workspaceHashFromDir,
};
