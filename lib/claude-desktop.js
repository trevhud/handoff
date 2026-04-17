/**
 * Claude Desktop session extraction
 * Fetches the latest conversation from Claude.ai via internal API
 */

const https = require('https');
const { log, renderMarkdown } = require('./utils');
const { readCookies, formatCookieHeader, isMacOS } = require('./cookies');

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

/**
 * Read the latest Claude Desktop session
 */
async function readSessionAsync() {
  if (!isMacOS()) {
    return {
      placeholder: true,
      text: 'Claude Desktop session extraction is only supported on macOS.',
      uri: RESOURCE_URI,
    };
  }

  // Read cookies from Claude Desktop
  const cookieResult = readCookies('claude', 'claude.ai');
  if (cookieResult.error) {
    return {
      placeholder: true,
      text: `Could not read Claude Desktop cookies: ${cookieResult.error}`,
      uri: RESOURCE_URI,
    };
  }

  const cookies = cookieResult.cookies;
  if (!cookies.sessionKey) {
    return {
      placeholder: true,
      text: 'No session found in Claude Desktop. Please log in to the Claude Desktop app.',
      uri: RESOURCE_URI,
    };
  }

  try {
    // Get organization ID
    const orgId = await getOrganizationId(cookies);

    // List conversations and get the most recent one
    const conversations = await listConversations(orgId, cookies);

    if (!conversations || conversations.length === 0) {
      return {
        placeholder: true,
        text: 'No conversations found in Claude Desktop.',
        uri: RESOURCE_URI,
      };
    }

    // Sort by updated_at to get most recent
    const sorted = conversations.sort((a, b) =>
      new Date(b.updated_at) - new Date(a.updated_at),
    );
    const latestConvo = sorted[0];

    // Get full conversation with messages
    const fullConvo = await getConversation(orgId, latestConvo.uuid, cookies);
    const messages = extractMessages(fullConvo);

    if (messages.length === 0) {
      return {
        placeholder: true,
        text: `Found conversation "${latestConvo.name}" but it has no messages.`,
        uri: RESOURCE_URI,
      };
    }

    // Render as markdown
    const projectKey = latestConvo.name || 'Claude Desktop';
    const markdown = renderMarkdown(
      'Claude Desktop',
      projectKey,
      `claude.ai/chat/${latestConvo.uuid}`,
      messages,
    );

    return {
      uri: RESOURCE_URI,
      mimeType: 'text/markdown',
      name: 'handoff – Claude Desktop last session',
      description: 'Latest Claude Desktop conversation from claude.ai',
      text: markdown,
    };
  } catch (err) {
    log('Claude Desktop session error:', err.message);
    return {
      placeholder: true,
      text: `Failed to fetch Claude Desktop session: ${err.message}`,
      uri: RESOURCE_URI,
    };
  }
}

/**
 * Synchronous wrapper that returns a promise result or placeholder
 */
function readSession() {
  // Return a placeholder that will be replaced by async call
  // The main handler should await this
  return readSessionAsync();
}

module.exports = {
  RESOURCE_URI,
  readSession,
  readSessionAsync,
};
