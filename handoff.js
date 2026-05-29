#!/usr/bin/env node
/**
 * Handoff - MCP server that bridges Claude Code, Codex CLI, Gemini CLI, and desktop app sessions
 * Supports both STDIO (for Claude Desktop) and HTTP (for ChatGPT Desktop) transports
 */

const http = require('http');
const readline = require('readline');

const { log, truncateToTokenLimit, DEFAULT_MAX_TOKENS } = require('./lib/utils');
const claude = require('./lib/claude');
const codex = require('./lib/codex');
const gemini = require('./lib/gemini');
const claudeDesktop = require('./lib/claude-desktop');
const chatgpt = require('./lib/chatgpt');
const cursorAgent = require('./lib/cursor-agent');
const cowork = require('./lib/cowork');
const claudeCodeDesktop = require('./lib/claude-code-desktop');
const externalSave = require('./lib/external-save');
const { listSessionsForFolder, getSessionForFolder } = require('./lib/session-ops');
const { runCli } = require('./lib/cli');

// Server metadata
const SERVER_INFO = { name: 'handoff', version: '0.1.0' };
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const HTTP_PORT = process.env.HANDOFF_PORT || 3179;

// Server instructions - helps LLMs know when to use handoff tools
const SERVER_INSTRUCTIONS = 'Use this server when users ask to "take over from", "continue from", "pick up where X left off", or "see what X was working on" (where X is claude, codex, gemini, chatgpt, cursor, or a Claude desktop surface: chat/claude-desktop, cowork, or claude code). Call the appropriate get_*_session tool to retrieve their session context.';

// Tool definitions
const TOOLS = [
  {
    name: 'get_claude_session',
    description: 'Return the latest Claude Code session markdown for the current project (or a placeholder message if none). Call this when asked to "take over from claude", "continue from claude", or "see what claude was working on".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_codex_session',
    description: 'Return the latest Codex CLI session markdown for the current project (or a placeholder message if none). Call this when asked to "take over from codex", "continue from codex", or "see what codex was working on".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_gemini_session',
    description: 'Return the latest Gemini CLI session markdown for the current project (cwd-scoped, or a placeholder message if none). Call this when asked to "take over from gemini", "continue from gemini", or "see what gemini was working on".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_claude_desktop_session',
    description: 'Return the latest Claude Desktop Chat (claude.ai) conversation markdown (or a placeholder message if none). Searches both the work and personal accounts and returns the most recent, unless an account is specified. Call this when asked to "take over from claude desktop", "continue from claude.ai", or "see what was discussed in Claude Chat".',
    inputSchema: {
      type: 'object',
      properties: {
        account: {
          type: 'string',
          enum: ['work', 'personal'],
          description: 'Optional: restrict to the work or personal desktop account.',
        },
      },
      required: [],
    },
  },
  {
    name: 'get_claude_cowork_session',
    description: 'Return the latest Claude Cowork (agent mode) session markdown from the desktop app (or a placeholder message if none). Searches both accounts by default. Call this when asked to "take over from cowork", "continue from claude cowork", or "see what cowork was working on".',
    inputSchema: {
      type: 'object',
      properties: {
        account: {
          type: 'string',
          enum: ['work', 'personal'],
          description: 'Optional: restrict to the work or personal desktop account.',
        },
      },
      required: [],
    },
  },
  {
    name: 'get_claude_code_session',
    description: 'Return the latest Claude Code session started from the desktop app, resolved to its transcript (or a placeholder if none). Spans all project folders and both accounts. Call this when asked to "take over from claude code desktop" or "see the last thing I did in desktop Claude Code".',
    inputSchema: {
      type: 'object',
      properties: {
        account: {
          type: 'string',
          enum: ['work', 'personal'],
          description: 'Optional: restrict to the work or personal desktop account.',
        },
      },
      required: [],
    },
  },
  {
    name: 'get_chatgpt_session',
    description: 'Return the latest ChatGPT Desktop conversation markdown (or a placeholder message if none). Call this when asked to "take over from chatgpt", "continue from chatgpt", or "see what was discussed in ChatGPT".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_cursor_agent_session',
    description: 'Return the latest Cursor Agent session markdown for the current project (or a placeholder message if none). Call this when asked to "take over from cursor", "continue from cursor agent", or "see what cursor was working on".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_session_from_folder',
    description: 'Get session history from a different project folder. The AI should pass its own CLI type (claude/codex/gemini) and the folder path to pull context from. Optionally pass session_id from list_sessions_from_folder to select a specific session.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_path: {
          type: 'string',
          description: 'Path to the project folder (absolute, relative, or ~/...). Required for claude/codex/gemini/cursor; optional for cowork/claude-code (omit to get the newest across all folders).',
        },
        cli_type: {
          type: 'string',
          enum: ['claude', 'codex', 'gemini', 'cursor', 'cowork', 'claude-code'],
          description: 'Which CLI session to retrieve (the AI should pass its own type). cowork/claude-code read desktop-app surfaces and may be used without a project match.',
        },
        session_id: {
          type: 'string',
          description: 'Optional session id returned by list_sessions_from_folder (typically a file path)',
        },
        account: {
          type: 'string',
          enum: ['work', 'personal'],
          description: 'Optional: for cowork/claude-code, restrict to the work or personal desktop account.',
        },
      },
      required: ['cli_type'],
    },
  },
  {
    name: 'list_sessions_from_folder',
    description: 'List recent sessions from a different project folder so the user can pick one.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_path: {
          type: 'string',
          description: 'Path to the project folder (absolute, relative, or ~/...). Required for claude/codex/gemini/cursor; optional for cowork/claude-code (omit to list the newest across all folders).',
        },
        cli_type: {
          type: 'string',
          enum: ['claude', 'codex', 'gemini', 'cursor', 'cowork', 'claude-code'],
          description: 'Which CLI sessions to list (claude/codex/gemini/cursor/cowork/claude-code)',
        },
        limit: {
          type: 'integer',
          description: 'Max number of sessions to list (default: 5)',
        },
        account: {
          type: 'string',
          enum: ['work', 'personal'],
          description: 'Optional: for cowork/claude-code, restrict to the work or personal desktop account.',
        },
      },
      required: ['cli_type'],
    },
  },
  {
    name: 'save_session',
    description: 'Save your conversation context to disk so other AI agents (Claude Code, Codex, Gemini) can pick it up. Call this when the user asks to "save for handoff", "dump context", or wants to continue the conversation in another AI tool.',
    inputSchema: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'The conversation content in markdown format. Use this structure:\n\n## User\n<user message>\n\n## Assistant\n<assistant response>\n\nInclude all relevant messages from the conversation that provide context for the handoff.',
        },
      },
      required: ['content'],
    },
  },
];

function formatListToolText(cliType, targetDir, sessions) {
  if (!sessions.length) {
    return `No sessions found for ${cliType} in ${targetDir}.`;
  }

  const lines = [
    `Found ${sessions.length} ${cliType} session(s) for: ${targetDir}`,
    '',
    'Pick one by passing its session_id to get_session_from_folder.',
    '',
  ];

  sessions.forEach((session, index) => {
    const when = session.mtimeMs ? new Date(session.mtimeMs).toISOString() : 'unknown';
    lines.push(`${index + 1}. ${when}`);
    if (session.projectDir) {
      lines.push(`   project: ${session.projectDir}`);
    }
    if (session.lastUserPreview) {
      lines.push(`   last_user: ${session.lastUserPreview}`);
    }
    if (session.lastAssistantPreview) {
      lines.push(`   last_assistant: ${session.lastAssistantPreview}`);
    }
    lines.push(`   session_id: ${session.id}`);
  });

  return lines.join('\n');
}


/**
 * Handle MCP protocol requests (transport-agnostic)
 * Returns the response object (or null for notifications)
 * @param {object} msg - The JSON-RPC message
 * @param {object} options - Optional settings
 * @param {number} options.maxTokens - Max tokens for response content (applies truncation if set)
 */
async function handleRequest(msg, options = {}) {
  const { id, method, params = {} } = msg;
  const isNotification = (id === undefined || id === null);
  const { maxTokens } = options;

  // Initialize handshake
  if (method === 'initialize') {
    if (isNotification) return null;
    const clientVersion = params?.protocolVersion || DEFAULT_PROTOCOL_VERSION;
    const serverVersion = (clientVersion === '2025-06-18') ? '2025-06-18' : DEFAULT_PROTOCOL_VERSION;
    log('Initialize:', clientVersion, '->', serverVersion);
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: serverVersion,
        serverInfo: SERVER_INFO,
        capabilities: {
          resources: { listChanged: false, subscribe: false },
          tools: { listChanged: false },
        },
        instructions: SERVER_INSTRUCTIONS,
      },
    };
  }

  // Initialized notification
  if (method === 'initialized' || method === 'notifications/initialized') {
    log('Initialized notification received');
    return null;
  }

  // Ping
  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  // List resources
  if (method === 'resources/list') {
    try {
      const claudeRes = claude.readSession();
      const codexRes = codex.readSession();
      const geminiRes = gemini.readSession();

      const resources = [
        {
          uri: claudeRes.uri,
          name: claudeRes.name || 'handoff – Claude Code last session',
          description: claudeRes.description || claudeRes.text,
          mimeType: 'text/markdown',
        },
        {
          uri: codexRes.uri,
          name: codexRes.name || 'handoff – Codex CLI last session',
          description: codexRes.description || codexRes.text,
          mimeType: 'text/markdown',
        },
        {
          uri: geminiRes.uri,
          name: geminiRes.name || 'handoff – Gemini CLI last session',
          description: geminiRes.description || geminiRes.text,
          mimeType: 'text/markdown',
        },
        {
          uri: claudeDesktop.RESOURCE_URI,
          name: 'handoff – Claude Desktop last session',
          description: 'Latest Claude Desktop conversation from claude.ai',
          mimeType: 'text/markdown',
        },
        {
          uri: chatgpt.RESOURCE_URI,
          name: 'handoff – ChatGPT Desktop last session',
          description: 'Latest ChatGPT Desktop conversation',
          mimeType: 'text/markdown',
        },
        {
          uri: cursorAgent.RESOURCE_URI,
          name: 'handoff – Cursor Agent last session',
          description: 'Latest Cursor Agent conversation from ~/.cursor/projects',
          mimeType: 'text/markdown',
        },
        {
          uri: cowork.RESOURCE_URI,
          name: 'handoff – Claude Cowork last session',
          description: 'Latest Claude Cowork (agent mode) session from the desktop app',
          mimeType: 'text/markdown',
        },
        {
          uri: claudeCodeDesktop.RESOURCE_URI,
          name: 'handoff – Claude Code (desktop) last session',
          description: 'Latest Claude Code session started from the desktop app',
          mimeType: 'text/markdown',
        },
      ];

      return { jsonrpc: '2.0', id, result: { resources } };
    } catch (err) {
      log('resources/list error:', err.message);
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    }
  }

  // Read resource
  if (method === 'resources/read') {
    try {
      let res;
      if (params.uri === claude.RESOURCE_URI) {
        res = claude.readSession();
      } else if (params.uri === codex.RESOURCE_URI) {
        res = codex.readSession();
      } else if (params.uri === gemini.RESOURCE_URI) {
        res = gemini.readSession();
      } else if (params.uri === claudeDesktop.RESOURCE_URI) {
        res = await claudeDesktop.readSession();
      } else if (params.uri === chatgpt.RESOURCE_URI) {
        res = chatgpt.readSession();
      } else if (params.uri === cursorAgent.RESOURCE_URI) {
        res = cursorAgent.readSession();
      } else if (params.uri === cowork.RESOURCE_URI) {
        res = cowork.readSession();
      } else if (params.uri === claudeCodeDesktop.RESOURCE_URI) {
        res = claudeCodeDesktop.readSession();
      } else {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown resource' } };
      }

      // Apply token limit if specified (e.g., for Claude Code via STDIO)
      const text = maxTokens ? truncateToTokenLimit(res.text, maxTokens) : res.text;

      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{
            uri: res.uri,
            mimeType: 'text/markdown',
            text,
          }],
        },
      };
    } catch (err) {
      return { jsonrpc: '2.0', id, error: { code: -32603, message: err.message } };
    }
  }

  // List tools
  if (method === 'tools/list') {
    log('tools/list requested');
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }

  // Call tool
  if (method === 'tools/call') {
    const name = params?.name;
    log(`tools/call: ${name}`);

    try {
      let res;
      switch (name) {
      case 'get_claude_session':
        res = claude.readSession();
        break;
      case 'get_codex_session':
        res = codex.readSession();
        break;
      case 'get_gemini_session':
        res = gemini.readSession();
        break;
      case 'get_claude_desktop_session':
        res = await claudeDesktop.readSession({ account: params?.arguments?.account });
        break;
      case 'get_claude_cowork_session':
        res = cowork.readSession({ account: params?.arguments?.account });
        break;
      case 'get_claude_code_session':
        res = claudeCodeDesktop.readSession({ account: params?.arguments?.account });
        break;
      case 'get_chatgpt_session':
        res = chatgpt.readSession();
        break;
      case 'get_cursor_agent_session':
        res = cursorAgent.readSession();
        break;
      case 'get_session_from_folder':
        const { folder_path, cli_type, session_id, account: getAccount } = params?.arguments || {};
        {
          const result = getSessionForFolder(folder_path, cli_type, session_id, { account: getAccount });
          if (result.error) {
            res = { text: result.error };
          } else {
            res = result.result;
          }
        }
        break;
      case 'list_sessions_from_folder':
        const { folder_path: listFolder, cli_type: listType, limit, account: listAccount } = params?.arguments || {};
        {
          const result = listSessionsForFolder(listFolder, listType, limit, { account: listAccount });
          if (result.error) {
            res = { text: result.error };
          } else {
            res = { text: formatListToolText(listType, result.targetDir, result.sessions) };
          }
        }
        break;
      case 'save_session':
        const { content } = params?.arguments || {};
        if (!content) {
          res = { text: 'Error: content is required' };
        } else {
          const saveResult = externalSave.saveSession(content, 'chatgpt');
          if (saveResult.error) {
            res = { text: `Error: ${saveResult.error}` };
          } else {
            res = { text: `Session saved! Claude Code can now pick this up with: "take over from chatgpt"\n\nSaved to: ${saveResult.displayPath}` };
          }
        }
        break;
      default:
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool' } };
      }

      // Apply token limit if specified (e.g., for Claude Code via STDIO)
      const rawText = res.text || 'No content';
      const text = maxTokens ? truncateToTokenLimit(rawText, maxTokens) : rawText;

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text }],
        },
      };
    } catch (err) {
      log('Tool error:', err.message);
      return { jsonrpc: '2.0', id, error: { code: -32603, message: err.message } };
    }
  }

  // Unknown method
  if (isNotification) {
    log('Unknown notification:', method);
    return null;
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

// ============================================================================
// STDIO Transport
// ============================================================================

function startStdioTransport() {
  // Claude Code has a 250K token MCP limit; use conservative default
  const maxTokens = parseInt(process.env.HANDOFF_MAX_TOKENS, 10) || DEFAULT_MAX_TOKENS;
  log(`STDIO transport: token limit set to ${maxTokens.toLocaleString()}`);

  function send(response) {
    if (response) {
      process.stdout.write(JSON.stringify(response) + '\n');
    }
  }

  async function handleMessage(msg) {
    if (Array.isArray(msg)) {
      for (const item of msg) {
        try {
          const response = await handleRequest(item, { maxTokens });
          send(response);
        } catch (err) {
          log('Batch item error:', err.message);
          if (item?.id !== undefined) {
            send({ jsonrpc: '2.0', id: item.id, error: { code: -32603, message: err.message } });
          }
        }
      }
      return;
    }

    try {
      const response = await handleRequest(msg, { maxTokens });
      send(response);
    } catch (err) {
      log('Request error:', err.message);
      send({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32603, message: err.message } });
    }
  }

  process.stdin.setEncoding('utf8');
  const rl = readline.createInterface({ input: process.stdin });

  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed) return;

    try {
      const msg = JSON.parse(trimmed);
      handleMessage(msg);
    } catch (err) {
      log('Parse error:', err.message);
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
  });

  rl.on('close', () => process.exit(0));
  log('STDIO transport started');
}

// ============================================================================
// HTTP Transport (Streamable HTTP for ChatGPT Desktop)
// ============================================================================

function startHttpTransport() {
  const server = http.createServer(async (req, res) => {
    // CORS headers for local development
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Health check endpoint
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', server: SERVER_INFO }));
      return;
    }

    // MCP endpoint - accepts POST with JSON-RPC
    if (req.method === 'POST' && (req.url === '/' || req.url === '/mcp')) {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const msg = JSON.parse(body);
          log('HTTP request:', msg.method || 'batch');

          // Handle single request or batch
          if (Array.isArray(msg)) {
            const responses = [];
            for (const item of msg) {
              const response = await handleRequest(item);
              if (response) responses.push(response);
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(responses));
          } else {
            const response = await handleRequest(msg);
            if (response) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(response));
            } else {
              // Notification - no response body
              res.writeHead(202);
              res.end();
            }
          }
        } catch (err) {
          log('HTTP parse error:', err.message);
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          }));
        }
      });
      return;
    }

    // SSE endpoint for legacy clients
    if (req.method === 'GET' && req.url === '/sse') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });

      // Send endpoint info
      res.write('event: endpoint\ndata: /mcp\n\n');

      // Keep-alive ping every 30 seconds
      const pingInterval = setInterval(() => {
        res.write(`: ping ${new Date().toISOString()}\n\n`);
      }, 30000);

      req.on('close', () => {
        clearInterval(pingInterval);
        log('SSE connection closed');
      });

      log('SSE connection established');
      return;
    }

    // 404 for unknown routes
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(HTTP_PORT, '127.0.0.1', () => {
    log(`HTTP transport started on http://127.0.0.1:${HTTP_PORT}`);
    console.log(`Handoff MCP server running at http://127.0.0.1:${HTTP_PORT}`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      log(`Port ${HTTP_PORT} already in use - server may already be running`);
      process.exit(1);
    }
    throw err;
  });
}

// ============================================================================
// Main
// ============================================================================

// Error handlers
process.on('uncaughtException', (err) => {
  log('Uncaught exception:', err.message);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  log('Unhandled rejection:', reason);
  process.exit(1);
});

// Parse arguments
const args = process.argv.slice(2);

(async () => {
  // CLI mode (list/get/latest)
  const cliResult = await runCli(args);
  if (cliResult.handled) {
    process.exit(cliResult.exitCode);
  }

  // Preview mode: print sessions to stdout and exit
  if (args.includes('--preview')) {
    try {
      console.log('=== Claude Code ===');
      console.log(claude.readSession().text);
      console.log('\n---\n');
      console.log('=== Codex CLI ===');
      console.log(codex.readSession().text);
      console.log('\n---\n');
      console.log('=== Gemini CLI ===');
      console.log(gemini.readSession().text);
      console.log('\n---\n');
      console.log('=== Claude Desktop (Chat) ===');
      const claudeDesktopRes = await claudeDesktop.readSession();
      console.log(claudeDesktopRes.text);
      console.log('\n---\n');
      console.log('=== Claude Cowork ===');
      console.log(cowork.readSession().text);
      console.log('\n---\n');
      console.log('=== Claude Code (desktop) ===');
      console.log(claudeCodeDesktop.readSession().text);
      console.log('\n---\n');
      console.log('=== ChatGPT ===');
      const chatgptRes = chatgpt.readSession();
      console.log(chatgptRes.text);
      console.log('\n---\n');
      console.log('=== Cursor Agent ===');
      console.log(cursorAgent.readSession().text);
      process.exit(0);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  } else if (args.includes('--http')) {
    // HTTP mode for ChatGPT Desktop
    startHttpTransport();
  } else {
    // Default: STDIO mode for Claude Desktop
    startStdioTransport();
  }
})();
