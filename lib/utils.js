/**
 * Shared utilities for handoff MCP server
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

// Claude Code MCP has a 25,000 token limit.
// ~4 chars per token, aim for ~24K tokens to maximize context while staying under limit.
const DEFAULT_MAX_TOKENS = 24000;
const CHARS_PER_TOKEN = 4;

/**
 * Log to stderr (stdout reserved for MCP protocol)
 */
function log(...args) {
  console.error('[handoff]', ...args);
}

/**
 * Estimate token count from character count
 * Uses a rough approximation of ~4 characters per token
 */
function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * Truncate markdown session to fit within a token limit
 * Strategy: Keep first few messages (original context) + as much recent content as fits
 * @param {string} text - The markdown session text
 * @param {number} maxTokens - Maximum tokens allowed (default: 20,000)
 * @returns {string} - Truncated text with a note if truncation occurred
 */
function truncateToTokenLimit(text, maxTokens = DEFAULT_MAX_TOKENS) {
  if (!text) return text;

  const maxChars = maxTokens * CHARS_PER_TOKEN;

  if (text.length <= maxChars) {
    return text;
  }

  // Split into sections by "## User" or "## Assistant" headers
  // First section is the header/metadata, then alternating messages
  const sectionRegex = /^## (User|Assistant)/gm;
  const sections = [];
  let match;

  // Find all message boundaries
  const boundaries = [];
  while ((match = sectionRegex.exec(text)) !== null) {
    boundaries.push(match.index);
  }

  // Extract header (everything before first message)
  if (boundaries.length > 0) {
    sections.push({ type: 'header', content: text.slice(0, boundaries[0]) });

    // Extract each message section
    for (let i = 0; i < boundaries.length; i++) {
      const start = boundaries[i];
      const end = boundaries[i + 1] || text.length;
      const content = text.slice(start, end);
      const type = content.startsWith('## User') ? 'user' : 'assistant';
      sections.push({ type, content });
    }
  } else {
    // No message structure found, fall back to simple tail truncation
    return simpleTruncate(text, maxChars);
  }

  // Strategy: Keep header + first N messages + as many recent messages as fit
  const KEEP_FIRST_MESSAGES = 3; // Keep first 3 messages (usually the original ask + first response)
  const header = sections[0];
  const messages = sections.slice(1);

  if (messages.length <= KEEP_FIRST_MESSAGES) {
    // Not enough messages to need smart truncation
    return simpleTruncate(text, maxChars);
  }

  // Calculate space budget
  const headerSize = header.content.length;
  const firstMessages = messages.slice(0, KEEP_FIRST_MESSAGES);
  const firstMessagesSize = firstMessages.reduce((sum, m) => sum + m.content.length, 0);
  const truncationNoteSize = 250; // Reserve space for truncation note

  const availableForRecent = maxChars - headerSize - firstMessagesSize - truncationNoteSize;

  if (availableForRecent <= 0) {
    // Even first messages don't fit, fall back to simple truncation
    return simpleTruncate(text, maxChars);
  }

  // Fill remaining space with recent messages (from the end)
  const recentMessages = messages.slice(KEEP_FIRST_MESSAGES);
  const selectedRecent = [];
  let recentSize = 0;

  for (let i = recentMessages.length - 1; i >= 0; i--) {
    const msg = recentMessages[i];
    if (recentSize + msg.content.length <= availableForRecent) {
      selectedRecent.unshift(msg);
      recentSize += msg.content.length;
    } else {
      break; // Can't fit more
    }
  }

  const skippedCount = recentMessages.length - selectedRecent.length;
  const skippedMessages = recentMessages.slice(0, skippedCount);
  const skippedChars = skippedMessages.reduce((sum, m) => sum + m.content.length, 0);
  const skippedTokens = Math.ceil(skippedChars / CHARS_PER_TOKEN);

  // Build the truncated output
  const parts = [header.content];

  // Add first messages
  for (const msg of firstMessages) {
    parts.push(msg.content);
  }

  // Add truncation note if we skipped messages
  if (skippedCount > 0) {
    parts.push([
      '',
      '---',
      '',
      `> **[${skippedCount} messages truncated]** (~${skippedTokens.toLocaleString()} tokens omitted to fit context limit)`,
      '',
      '---',
      '',
    ].join('\n'));
  }

  // Add recent messages
  for (const msg of selectedRecent) {
    parts.push(msg.content);
  }

  return parts.join('');
}

/**
 * Simple tail truncation fallback
 */
function simpleTruncate(text, maxChars) {
  if (text.length <= maxChars) return text;

  const charsToRemove = text.length - maxChars;
  const estimatedRemovedTokens = Math.ceil(charsToRemove / CHARS_PER_TOKEN);

  // Find a good truncation point (after a newline if possible)
  let truncateAt = charsToRemove;
  const searchStart = Math.max(0, truncateAt - 500);
  const searchEnd = Math.min(text.length, truncateAt + 500);
  const searchRegion = text.slice(searchStart, searchEnd);
  const newlineIndex = searchRegion.indexOf('\n');

  if (newlineIndex !== -1) {
    truncateAt = searchStart + newlineIndex + 1;
  }

  const truncatedText = text.slice(truncateAt);
  const truncationNote = [
    '> **Note:** Session truncated to fit token limits.',
    `> ~${estimatedRemovedTokens.toLocaleString()} tokens of earlier content omitted.`,
    '',
    '---',
    '',
  ].join('\n');

  return truncationNote + truncatedText;
}

/**
 * Convert a directory path to Claude Code's project-key format.
 * Claude replaces every non-alphanumeric character (path separators, dots,
 * etc.) with a single dash, without collapsing runs — so `/Users/a.b/Code` and
 * `.../workers/.worktrees` become `-Users-a-b-Code` and `...workers--worktrees`.
 */
function projectKeyFromDir(dir) {
  const abs = path.resolve(dir);
  return abs.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * Resolve a folder path (handles ~, relative, absolute)
 * Returns { absolutePath } or { error }
 */
function resolveProjectPath(folderPath) {
  let resolved = folderPath;
  if (resolved.startsWith('~')) {
    resolved = path.join(os.homedir(), resolved.slice(1));
  }
  const abs = path.resolve(resolved);

  if (!fs.existsSync(abs)) {
    return { error: `Folder does not exist: ${abs}` };
  }

  try {
    const stat = fs.statSync(abs);
    if (!stat.isDirectory()) {
      return { error: `Path is not a directory: ${abs}` };
    }
  } catch (err) {
    return { error: `Cannot access path: ${abs} (${err.message})` };
  }

  return { absolutePath: abs };
}

/**
 * Find the latest .jsonl file in a directory by modification time
 */
function findLatestJsonlFile(dir) {
  const entries = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl'));
  if (!entries.length) return null;

  const sorted = entries
    .map(name => {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      return { name: full, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  return sorted[0].name;
}

/**
 * Recursively list all files with a given extension
 */
function listFilesRecursive(rootDir, extension) {
  const out = [];
  if (!fs.existsSync(rootDir)) return out;

  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, extension));
    } else if (entry.isFile() && entry.name.endsWith(extension)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Convert absolute path to display-friendly format (replace homedir with ~)
 */
function toDisplayPath(filePath) {
  const home = os.homedir();
  if (filePath.startsWith(home)) {
    return '~' + filePath.slice(home.length).split(path.sep).join('/');
  }
  return filePath;
}

/**
 * Build a short preview string from message list
 */
function buildPreview(messages, maxLen = 160, role = null, direction = 'last') {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  let candidates = messages.filter(m => m && m.text);
  if (role) {
    candidates = candidates.filter(m => m.role === role);
  }
  if (!candidates.length) return '';
  const pick = direction === 'first' ? candidates[0] : candidates[candidates.length - 1];
  const text = (pick?.text || '').trim();
  if (!text) return '';
  const singleLine = text.replace(/\s+/g, ' ');
  if (singleLine.length <= maxLen) return singleLine;
  return singleLine.slice(0, maxLen - 1) + '…';
}

/**
 * Render session messages as markdown
 */
function renderMarkdown(agentLabel, projectKey, sessionFile, messages) {
  const rel = toDisplayPath(sessionFile);
  const lines = [
    `# ${agentLabel}: latest session for ${projectKey}`,
    '',
    '### Handoff Prompt',
    'You are picking up the same task where the previous agent left off. Use the conversation below as prior context and continue naturally without repeating steps unless needed.',
    '',
    `Source file: \`${rel}\``,
    `Messages shown: ${messages.length}`,
    '',
  ];

  for (const msg of messages) {
    const prefix = msg.role === 'user' ? 'User' : 'Assistant';
    const time = msg.time ? ` (${msg.time})` : '';
    lines.push(`## ${prefix}${time}`);
    lines.push('');
    lines.push(msg.text.trim());
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Build a resource object for MCP
 */
function buildResource({ uri, agentLabel, description, projectDir, sessionFile, messages }) {
  const projectKey = path.basename(projectDir);
  const markdown = renderMarkdown(agentLabel, projectKey, sessionFile, messages);
  return {
    uri,
    mimeType: 'text/markdown',
    name: `handoff – ${agentLabel} last session`,
    description,
    text: markdown,
  };
}

module.exports = {
  log,
  projectKeyFromDir,
  resolveProjectPath,
  findLatestJsonlFile,
  listFilesRecursive,
  toDisplayPath,
  buildPreview,
  renderMarkdown,
  buildResource,
  estimateTokens,
  truncateToTokenLimit,
  DEFAULT_MAX_TOKENS,
};
