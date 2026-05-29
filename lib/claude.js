/**
 * Claude Code session extraction
 * Reads sessions from ~/.claude/projects/<project-key>/
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  projectKeyFromDir,
  findLatestJsonlFile,
  buildResource,
  toDisplayPath,
  buildPreview,
} = require('./utils');

const RESOURCE_URI = 'handoff://claude-last-session';

/**
 * Normalize Claude message content parts to text
 */
function normalizeContent(parts) {
  if (!Array.isArray(parts)) return '';
  return parts
    .map(part => {
      if (part.type === 'text' && part.text) return part.text;
      if (part.type === 'tool_use' && part.name) return `[tool:${part.name}]`;
      if (part.type === 'tool_result' && part.content) {
        if (Array.isArray(part.content)) {
          return part.content
            .map(c => {
              if (c?.type === 'image' && c?.source?.data) {
                return `[image:${c.source?.type || 'base64'} result omitted]`;
              }
              if (typeof c === 'string') return c;
              return '';
            })
            .filter(Boolean)
            .join('\n');
        }
        if (part.content.media_type && part.content.data) {
          return `[${part.content.media_type} result omitted]`;
        }
        if (typeof part.content === 'string') return part.content;
        try {
          return JSON.stringify(part.content, null, 2);
        } catch {
          return '[tool_result]';
        }
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Extract messages from a Claude session file
 */
function extractMessages(sessionFile) {
  const lines = fs.readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean);
  const messages = [];

  for (const line of lines) {
    try {
      const rec = JSON.parse(line);
      const role = rec?.message?.role || rec?.type;
      if (!['user', 'assistant'].includes(role)) continue;
      const text = normalizeContent(rec.message?.content);
      if (!text) continue;
      messages.push({
        role,
        time: rec.timestamp || rec.datetime || '',
        text,
      });
    } catch {
      continue;
    }
  }
  return messages;
}

/**
 * Get possible Claude config directories (platform-specific)
 * - macOS/Windows: ~/.claude
 * - Linux: ~/.config/claude (new) or ~/.claude (legacy)
 */
function getClaudeConfigDirs() {
  const home = os.homedir();
  const dirs = [path.join(home, '.claude')];

  // Linux may use XDG config path
  if (process.platform === 'linux') {
    dirs.unshift(path.join(home, '.config', 'claude'));
  }

  return dirs;
}

/**
 * Locate the Claude project directory for a given folder
 * Checks multiple config locations for cross-platform support
 */
function locateProjectDir(dir = process.cwd()) {
  const key = projectKeyFromDir(dir);
  const configDirs = getClaudeConfigDirs();

  // Find first existing config directory
  for (const configDir of configDirs) {
    const projectPath = path.join(configDir, 'projects', key);
    if (fs.existsSync(projectPath)) {
      return { key, path: projectPath };
    }
  }

  // Default to first option if none exist
  return { key, path: path.join(configDirs[0], 'projects', key) };
}

/**
 * Read the latest Claude session for the current project
 */
function readSession() {
  const { path: projPath } = locateProjectDir();

  if (!fs.existsSync(projPath)) {
    return {
      placeholder: true,
      text: `No Claude history found for cwd.\nExpected directory: ${projPath}`,
      uri: RESOURCE_URI,
    };
  }

  const sessionFile = findLatestJsonlFile(projPath);
  if (!sessionFile) {
    return {
      placeholder: true,
      text: `No JSONL sessions found in ${projPath}`,
      uri: RESOURCE_URI,
    };
  }

  const messages = extractMessages(sessionFile);
  return buildResource({
    uri: RESOURCE_URI,
    agentLabel: 'Claude Code',
    description: 'Latest Claude Code session from ~/.claude/projects for the current project.',
    projectDir: projPath,
    sessionFile,
    messages,
  });
}

/**
 * Read Claude session from a specific file
 */
function readSessionFromFile(sessionFile, targetDir) {
  const messages = extractMessages(sessionFile);
  const rel = toDisplayPath(sessionFile);
  const markdown = [
    `# Claude Code: session from ${targetDir}`,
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
 * Read Claude session from a specific folder
 */
function readSessionFromFolder(targetDir) {
  const key = projectKeyFromDir(targetDir);
  const configDirs = getClaudeConfigDirs();

  // Find first existing project directory
  let projPath = null;
  for (const configDir of configDirs) {
    const candidate = path.join(configDir, 'projects', key);
    if (fs.existsSync(candidate)) {
      projPath = candidate;
      break;
    }
  }

  if (!projPath) {
    const searchedPaths = configDirs.map(d => path.join(d, 'projects', key)).join('\n  ');
    return {
      placeholder: true,
      text: `No Claude history found for folder: ${targetDir}\nSearched:\n  ${searchedPaths}`,
    };
  }

  const sessionFile = findLatestJsonlFile(projPath);
  if (!sessionFile) {
    return {
      placeholder: true,
      text: `No JSONL sessions found in ${projPath}`,
    };
  }

  return readSessionFromFile(sessionFile, targetDir);
}

/**
 * List recent Claude sessions for a specific folder
 */
function listSessionsFromFolder(targetDir, limit = 5) {
  const key = projectKeyFromDir(targetDir);
  const configDirs = getClaudeConfigDirs();

  let projPath = null;
  for (const configDir of configDirs) {
    const candidate = path.join(configDir, 'projects', key);
    if (fs.existsSync(candidate)) {
      projPath = candidate;
      break;
    }
  }

  if (!projPath || !fs.existsSync(projPath)) {
    const searchedPaths = configDirs.map(d => path.join(d, 'projects', key)).join('\n  ');
    return { error: `No Claude history found for folder: ${targetDir}\nSearched:\n  ${searchedPaths}` };
  }

  const files = fs.readdirSync(projPath)
    .filter(f => f.endsWith('.jsonl'))
    .map(name => {
      const full = path.join(projPath, name);
      const stat = fs.statSync(full);
      return { file: full, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, Math.max(1, limit));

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
  normalizeContent,
  locateProjectDir,
};
