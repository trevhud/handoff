/**
 * External session save module
 * Allows external AI agents (ChatGPT, etc.) to save their context to disk
 * for handoff to other agents
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { log, toDisplayPath } = require('./utils');

/**
 * Base directory for saved sessions
 */
const SESSIONS_BASE = path.join(os.homedir(), '.handoff', 'sessions');

/**
 * Generate a short hash of the cwd for filename uniqueness
 */
function cwdHash(dir) {
  return crypto.createHash('sha256').update(dir).digest('hex').slice(0, 8);
}

/**
 * Save a session to disk
 * @param {string} content - The session content (markdown)
 * @param {string} cliType - The source agent type (e.g., 'chatgpt')
 * @param {string} projectDir - The project directory (defaults to cwd)
 * @returns {Object} - { success, path } or { error }
 */
function saveSession(content, cliType = 'chatgpt', projectDir = null) {
  try {
    // Use provided projectDir or default to home directory for HTTP requests
    const dir = projectDir || os.homedir();
    const sessionDir = path.join(SESSIONS_BASE, cliType);

    // Ensure directory exists
    fs.mkdirSync(sessionDir, { recursive: true });

    // Generate filename: timestamp-cwdhash.md
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const hash = cwdHash(dir);
    const filename = `${timestamp}-${hash}.md`;
    const filePath = path.join(sessionDir, filename);

    // Prepend metadata header
    const header = [
      '---',
      `source: ${cliType}`,
      `project: ${dir}`,
      `saved: ${new Date().toISOString()}`,
      '---',
      '',
    ].join('\n');

    fs.writeFileSync(filePath, header + content, 'utf8');

    log(`Saved session to ${toDisplayPath(filePath)}`);

    return {
      success: true,
      path: filePath,
      displayPath: toDisplayPath(filePath),
    };
  } catch (err) {
    log('Error saving session:', err.message);
    return { error: `Failed to save session: ${err.message}` };
  }
}

/**
 * Find the latest session for a given cli type and project
 * @param {string} cliType - The source agent type
 * @param {string} projectDir - The project directory to match (optional)
 * @returns {string|null} - Path to latest session file or null
 */
function findLatestSession(cliType, projectDir = null) {
  const sessionDir = path.join(SESSIONS_BASE, cliType);

  if (!fs.existsSync(sessionDir)) {
    return null;
  }

  // If no projectDir specified, return the most recent file overall
  if (!projectDir) {
    const files = fs.readdirSync(sessionDir)
      .filter(f => f.endsWith('.md'))
      .map(f => ({
        name: f,
        path: path.join(sessionDir, f),
        mtime: fs.statSync(path.join(sessionDir, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);

    return files.length > 0 ? files[0].path : null;
  }

  const hash = cwdHash(projectDir);
  const files = fs.readdirSync(sessionDir)
    .filter(f => f.endsWith('.md') && f.includes(hash))
    .map(f => ({
      name: f,
      path: path.join(sessionDir, f),
      mtime: fs.statSync(path.join(sessionDir, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  return files.length > 0 ? files[0].path : null;
}

/**
 * Read a session file and parse its content
 * @param {string} filePath - Path to the session file
 * @returns {Object} - { content, metadata } or { error }
 */
function readSessionFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');

    // Parse YAML frontmatter if present
    let content = raw;
    const metadata = {};

    if (raw.startsWith('---')) {
      const endIndex = raw.indexOf('---', 3);
      if (endIndex !== -1) {
        const frontmatter = raw.slice(4, endIndex).trim();
        content = raw.slice(endIndex + 4).trim();

        // Simple YAML parsing for our known fields
        for (const line of frontmatter.split('\n')) {
          const [key, ...valueParts] = line.split(':');
          if (key && valueParts.length) {
            metadata[key.trim()] = valueParts.join(':').trim();
          }
        }
      }
    }

    return { content, metadata, path: filePath };
  } catch (err) {
    return { error: `Failed to read session: ${err.message}` };
  }
}

module.exports = {
  SESSIONS_BASE,
  saveSession,
  findLatestSession,
  readSessionFile,
};
