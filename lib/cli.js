/**
 * CLI interface for handoff
 */

const claude = require('./claude');
const codex = require('./codex');
const gemini = require('./gemini');
const cursorAgent = require('./cursor-agent');
const claudeDesktop = require('./claude-desktop');
const cowork = require('./cowork');
const claudeCodeDesktop = require('./claude-code-desktop');
const { truncateToTokenLimit } = require('./utils');
const { listSessionsForFolder, getSessionForFolder } = require('./session-ops');
const { VALID_ACCOUNTS } = require('./claude-app');

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function printHelp() {
  const text = [
    'Usage: handoff <command> [options]',
    '',
    'Commands:',
    '  list   List recent sessions for a folder',
    '  get    Get session content for a folder',
    '  latest Get latest session for current cwd',
    '',
    'Options:',
    '  --folder <path>     Project folder (absolute/relative/~/...)',
    '                      Optional for cowork/claude-code/chat (newest across all folders)',
    '  --cli <type>        claude | codex | gemini | cursor | cowork | claude-code | chat',
    '  --account <name>    Desktop account: work | personal (cowork/claude-code/chat)',
    '  --limit <n>         Limit for list (default: 5)',
    '  --session-id <id>   Session id from list output',
    '  --max-tokens <n>    Truncate session output to token limit',
    '  --json              JSON output',
  ].join('\n');
  process.stdout.write(text + '\n');
}

function formatListText(cliType, targetDir, sessions) {
  const lines = [
    '---',
    'type: list',
    `cli: ${cliType}`,
    `folder: ${targetDir}`,
    `count: ${sessions.length}`,
    '---',
    '',
  ];

  sessions.forEach((session, index) => {
    const when = session.mtimeMs ? new Date(session.mtimeMs).toISOString() : 'unknown';
    const user = session.lastUserPreview ? ` | user: ${session.lastUserPreview}` : '';
    const assistant = session.lastAssistantPreview ? ` | assistant: ${session.lastAssistantPreview}` : '';
    lines.push(`${index + 1}. ${when}${user}${assistant}`);
    if (session.projectDir) {
      lines.push(`   project: ${session.projectDir}`);
    }
    lines.push(`   session_id: ${session.id}`);
  });

  return lines.join('\n');
}

function formatSessionText(cliType, targetDir, sessionId, text) {
  const lines = [
    '---',
    'type: session',
    `cli: ${cliType}`,
    `folder: ${targetDir}`,
    sessionId ? `session_id: ${sessionId}` : null,
    '---',
    '',
    text,
  ].filter(Boolean);

  return lines.join('\n');
}

function readLatest(cliType, opts = {}) {
  switch (cliType) {
  case 'claude':
    return claude.readSession();
  case 'codex':
    return codex.readSession();
  case 'gemini':
    return gemini.readSession();
  case 'cursor':
    return cursorAgent.readSession();
  case 'cowork':
    return cowork.readSession(opts);
  case 'claude-code':
    return claudeCodeDesktop.readSession(opts);
  case 'chat':
    return claudeDesktop.readSession(opts);
  default:
    return { error: 'Missing or invalid parameter: cli_type (must be one of: claude, codex, gemini, cursor, cowork, claude-code, chat)' };
  }
}

async function runCli(argv) {
  if (!argv.length) return { handled: false };
  if (argv[0].startsWith('--')) return { handled: false };

  const args = parseArgs(argv);
  const cmd = args._[0];
  const cliType = args.cli;
  const folderPath = args.folder;
  const limit = args.limit ? Number(args.limit) : undefined;
  const sessionId = args['session-id'];
  const maxTokens = args['max-tokens'] ? Number(args['max-tokens']) : null;
  const json = Boolean(args.json);
  const account = typeof args.account === 'string' ? args.account : undefined;

  if (args.help || cmd === 'help') {
    printHelp();
    return { handled: true, exitCode: 0 };
  }

  if (account !== undefined && !VALID_ACCOUNTS.includes(account)) {
    process.stderr.write(`Invalid --account: ${account} (must be ${VALID_ACCOUNTS.join(' or ')})\n`);
    return { handled: true, exitCode: 1 };
  }

  if (cmd === 'list') {
    const result = listSessionsForFolder(folderPath, cliType, limit, { account });
    if (result.error) {
      process.stderr.write(result.error + '\n');
      return { handled: true, exitCode: 1 };
    }

    const payload = {
      type: 'list',
      cli: cliType,
      folder: result.targetDir,
      count: result.sessions.length,
      sessions: result.sessions,
    };

    const output = json
      ? JSON.stringify(payload, null, 2)
      : formatListText(cliType, result.targetDir, result.sessions);

    process.stdout.write(output + '\n');
    return { handled: true, exitCode: 0 };
  }

  if (cmd === 'get') {
    const result = getSessionForFolder(folderPath, cliType, sessionId, { account });
    if (result.error) {
      process.stderr.write(result.error + '\n');
      return { handled: true, exitCode: 1 };
    }

    const rawText = result.result.text || 'No content';
    const text = Number.isFinite(maxTokens) && maxTokens > 0
      ? truncateToTokenLimit(rawText, maxTokens)
      : rawText;

    const payload = {
      type: 'session',
      cli: cliType,
      folder: result.targetDir,
      session_id: sessionId || null,
      text,
    };

    const output = json
      ? JSON.stringify(payload, null, 2)
      : formatSessionText(cliType, result.targetDir, sessionId, payload.text);

    process.stdout.write(output + '\n');
    return { handled: true, exitCode: 0 };
  }

  if (cmd === 'latest') {
    const res = await Promise.resolve(readLatest(cliType, { account }));
    if (res.error) {
      process.stderr.write(res.error + '\n');
      return { handled: true, exitCode: 1 };
    }

    const rawText = res.text || 'No content';
    const text = Number.isFinite(maxTokens) && maxTokens > 0
      ? truncateToTokenLimit(rawText, maxTokens)
      : rawText;

    const payload = {
      type: 'latest',
      cli: cliType,
      text,
    };

    const output = json
      ? JSON.stringify(payload, null, 2)
      : formatSessionText(cliType, process.cwd(), null, payload.text);

    process.stdout.write(output + '\n');
    return { handled: true, exitCode: 0 };
  }

  printHelp();
  return { handled: true, exitCode: 1 };
}

module.exports = {
  runCli,
};
