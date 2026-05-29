/**
 * Claude Desktop session extraction
 * Fetches the latest conversation from Claude.ai via internal API
 */

const https = require('https');
const { log, renderMarkdown } = require('./utils');
const { readCookies, formatCookieHeader, isMacOS } = require('./cookies');
const { assertValidAccount } = require('./claude-app');

const RESOURCE_URI = 'handoff://claude-desktop-last-session';

const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Claude/0.1.0 Safari/537.36';

/**
 * Make an HTTPS request with cookies
 */
function apiRequest(path, cookies) {
  return new Promise((resolve, reject) => {
    const cookieHeader = formatCookieHeader(cookies);

    const options = {
      hostname: 'claude.ai',
      path,
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
        'Accept-Language': 'en-US,en;q=0.5',
        'Content-Type': 'application/json',
        'Cookie': cookieHeader,
        'Referer': 'https://claude.ai/chats',
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode === 200) {
          try {
            resolve(JSON.parse(data));
          } catch (err) {
            reject(new Error(`Failed to parse response: ${err.message}`));
          }
        } else if (res.statusCode === 401 || res.statusCode === 403) {
          reject(new Error('Session expired. Please log in to Claude Desktop again.'));
        } else {
          reject(new Error(`API request failed: ${res.statusCode} ${res.statusMessage}`));
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });
    req.end();
  });
}

/**
 * Get the user's organization ID from the account info
 */
async function getOrganizationId(cookies) {
  const data = await apiRequest('/api/organizations', cookies);
  if (Array.isArray(data) && data.length > 0) {
    return data[0].uuid;
  }
  throw new Error('No organization found');
}

/**
 * List recent conversations
 */
async function listConversations(orgId, cookies) {
  const data = await apiRequest(`/api/organizations/${orgId}/chat_conversations`, cookies);
  return data;
}

/**
 * Get full conversation details including messages
 */
async function getConversation(orgId, conversationId, cookies) {
  const data = await apiRequest(`/api/organizations/${orgId}/chat_conversations/${conversationId}`, cookies);
  return data;
}

/**
 * Extract messages from Claude.ai conversation format
 */
function extractMessages(conversation) {
  const messages = [];

  if (!conversation.chat_messages || !Array.isArray(conversation.chat_messages)) {
    return messages;
  }

  for (const msg of conversation.chat_messages) {
    const role = msg.sender === 'human' ? 'user' : 'assistant';
    let text = '';

    // Handle different content formats
    if (typeof msg.text === 'string') {
      text = msg.text;
    } else if (Array.isArray(msg.content)) {
      text = msg.content
        .map(c => {
          if (typeof c === 'string') return c;
          if (c.type === 'text') return c.text || '';
          if (c.type === 'tool_use') return `[tool: ${c.name}]`;
          if (c.type === 'tool_result') return '[tool result]';
          return '';
        })
        .filter(Boolean)
        .join('\n');
    }

    if (text) {
      messages.push({
        role,
        time: msg.created_at || '',
        text,
      });
    }
  }

  return messages;
}

// Maps the user-facing account alias to its cookie source (see lib/cookies.js).
// 'work' is the default Claude install, 'personal' is Claude-Personal.
const ACCOUNT_COOKIE_APP = {
  work: 'claude',
  personal: 'claude-personal',
};

/**
 * Resolve the newest conversation metadata for a single account.
 * @returns {Promise<{account, orgId, cookies, convo}|{account, error}>}
 */
async function fetchNewestForAccount(account) {
  const cookieApp = ACCOUNT_COOKIE_APP[account];
  const cookieResult = readCookies(cookieApp, 'claude.ai');
  if (cookieResult.error) {
    return { account, error: cookieResult.error };
  }
  const cookies = cookieResult.cookies;
  if (!cookies.sessionKey) {
    return { account, error: 'not logged in (no session cookie)' };
  }

  try {
    const orgId = await getOrganizationId(cookies);
    const conversations = await listConversations(orgId, cookies);
    if (!conversations || conversations.length === 0) {
      return { account, error: 'no conversations found' };
    }
    const newest = conversations.sort((a, b) =>
      new Date(b.updated_at) - new Date(a.updated_at),
    )[0];
    return { account, orgId, cookies, convo: newest };
  } catch (err) {
    return { account, error: err.message };
  }
}

/**
 * Read the latest Claude Desktop (Chat) session.
 * Without an account, the newest conversation across both accounts wins.
 * @param {object} [opts]
 * @param {string} [opts.account] - 'work' or 'personal' to restrict
 */
async function readSessionAsync(opts = {}) {
  if (!isMacOS()) {
    return {
      placeholder: true,
      text: 'Claude Desktop session extraction is only supported on macOS.',
      uri: RESOURCE_URI,
    };
  }

  assertValidAccount(opts.account);
  const accounts = opts.account ? [opts.account] : Object.keys(ACCOUNT_COOKIE_APP);
  const results = await Promise.all(accounts.map(fetchNewestForAccount));

  const candidates = results.filter(r => r.convo);
  if (candidates.length === 0) {
    const detail = results.map(r => `  - ${r.account}: ${r.error}`).join('\n');
    return {
      placeholder: true,
      uri: RESOURCE_URI,
      text: `No Claude Desktop conversations available.\n${detail}`,
    };
  }

  // Newest conversation across the available accounts wins.
  const winner = candidates.sort((a, b) =>
    new Date(b.convo.updated_at) - new Date(a.convo.updated_at),
  )[0];

  try {
    const fullConvo = await getConversation(winner.orgId, winner.convo.uuid, winner.cookies);
    const messages = extractMessages(fullConvo);

    if (messages.length === 0) {
      return {
        placeholder: true,
        uri: RESOURCE_URI,
        text: `Found conversation "${winner.convo.name}" (${winner.account}) but it has no messages.`,
      };
    }

    const label = `${winner.convo.name || 'Claude Desktop'} [${winner.account}]`;
    const markdown = renderMarkdown(
      'Claude Desktop',
      label,
      `claude.ai/chat/${winner.convo.uuid}`,
      messages,
    );

    return {
      uri: RESOURCE_URI,
      mimeType: 'text/markdown',
      name: 'handoff – Claude Desktop last session',
      description: 'Latest Claude Desktop (Chat) conversation from claude.ai',
      text: markdown,
    };
  } catch (err) {
    log('Claude Desktop session error:', err.message);
    return {
      placeholder: true,
      uri: RESOURCE_URI,
      text: `Failed to fetch Claude Desktop session (${winner.account}): ${err.message}`,
    };
  }
}

/**
 * Wrapper that returns the async session promise.
 * The MCP/CLI handler awaits this.
 */
function readSession(opts = {}) {
  return readSessionAsync(opts);
}

module.exports = {
  RESOURCE_URI,
  readSession,
  readSessionAsync,
};
