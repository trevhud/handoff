# Handoff

[![CI](https://github.com/trevhud/handoff/actions/workflows/ci.yml/badge.svg)](https://github.com/trevhud/handoff/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A lightweight MCP server that enables seamless context handoff between Claude Code, Codex CLI, Gemini CLI, Cursor Agent, and the Claude desktop app (Chat, Cowork, and Code surfaces). Pick up exactly where you left off when switching between AI coding assistants.

## Why Handoff?

When working on a project, you might start with Claude Code, then switch to Codex for a specific task, or try Gemini for a different perspective. Each switch normally means losing all the context from your previous session.

Handoff solves this by exposing your recent session history as MCP tools, letting any AI CLI instantly catch up on what you've been working on.

## Install

Handoff runs from source — clone the repo and point your MCP client at
`handoff.js`. The server has **no runtime dependencies**, so no install step is
needed to run it (the lone `devDependency`, ESLint, is only for linting/tests).

> **Note:** the `handoff-mcp` name on npm is an unrelated third-party project —
> do **not** `npm install -g handoff-mcp` or `npx handoff-mcp`. Use the local
> clone as shown below.

```bash
git clone https://github.com/trevhud/handoff.git
cd handoff

# Preview the sessions it can see (no install required):
node handoff.js --preview
```

In the MCP config snippets below, replace `/path/to/handoff/handoff.js` with the
absolute path to your clone. Use an absolute path for `command` too if `node`
isn't on your launcher's `PATH` — GUI apps (e.g. Claude Desktop) and `nvm`-based
setups often don't inherit it, so prefer something stable like
`/opt/homebrew/bin/node`.

## Quick Start

### Add to Claude Code

Add to your `~/.claude.json`:

```json
{
  "mcpServers": {
    "handoff": {
      "command": "node",
      "args": ["/path/to/handoff/handoff.js"]
    }
  }
}
```

### Add to the Claude desktop app

Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS),
then fully quit and reopen the app:

```json
{
  "mcpServers": {
    "handoff": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/path/to/handoff/handoff.js"]
    }
  }
}
```

### Add to Codex CLI

Add to your MCP config:

```json
{
  "servers": {
    "handoff": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/handoff/handoff.js"]
    }
  }
}
```

## Tools

### Current Project Tools

| Tool | Description |
|------|-------------|
| `get_claude_session` | Get the latest Claude Code session for the current project |
| `get_codex_session` | Get the latest Codex CLI session for the current project |
| `get_gemini_session` | Get the latest Gemini CLI session |
| `get_cursor_agent_session` | Get the latest Cursor Agent session for the current project |

### Claude Desktop App Tools

The Claude desktop app has three surfaces. These tools read all of them, across **both** a work and a
personal install. By default they return the most recent session across both accounts; pass `account:
"work"` or `account: "personal"` to narrow.

| Tool | Surface | Source |
|------|---------|--------|
| `get_claude_desktop_session` | **Chat** | claude.ai conversations (via desktop cookies) |
| `get_claude_cowork_session` | **Cowork** | local agent-mode audit logs |
| `get_claude_code_session` | **Code** | desktop Code sessions, resolved to their `~/.claude/projects` transcript |

> Cowork and Code are also available as `cli_type` values (`cowork`, `claude-code`) in the cross-project
> tools and CLI below.

### Cross-Project Tool

| Tool | Description |
|------|-------------|
| `get_session_from_folder` | Pull session context from a different project folder |
| `list_sessions_from_folder` | List recent sessions from a different project folder for selection |

**Parameters for `get_session_from_folder`:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `folder_path` | string | Yes | Path to project folder (absolute, `~/...`, or relative) |
| `cli_type` | string | Yes | `"claude"`, `"codex"`, `"gemini"`, `"cursor"`, `"cowork"`, or `"claude-code"` |
| `session_id` | string | No | Session id returned by `list_sessions_from_folder` (typically a file path) |

**Example:**
```javascript
get_session_from_folder({
  folder_path: "~/Code/other-project",
  cli_type: "claude"
})
```

**Parameters for `list_sessions_from_folder`:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `folder_path` | string | Yes | Path to project folder (absolute, `~/...`, or relative) |
| `cli_type` | string | Yes | `"claude"`, `"codex"`, `"gemini"`, `"cursor"`, `"cowork"`, or `"claude-code"` |
| `limit` | number | No | Max sessions to list (default: 5) |

**Example:**
```javascript
list_sessions_from_folder({
  folder_path: "~/Code/other-project",
  cli_type: "claude",
  limit: 5
})
```

## How It Works

- **Claude Code**: Reads from `~/.claude/projects/<project-key>/`
- **Codex CLI**: Reads from `~/.codex/sessions/` (matches by cwd)
- **Gemini CLI**: Reads from `~/.gemini/tmp/<projectHash>/chats/` (matches by cwd via `projectHash = sha256(cwd)`)
- **Cursor Agent**: Reads from `~/.cursor/projects/<workspace-key>/agent-transcripts/` (matches by cwd via workspace-key)

### Claude Desktop App (macOS)

The desktop app stores data under one app-support directory per install:
`~/Library/Application Support/Claude` (work) and `…/Claude-Personal` (personal).

- **Chat**: cloud conversations fetched from claude.ai using the app's session cookie (decrypted from the
  macOS Keychain). Both installs share the `Claude Safe Storage` Keychain key.
- **Cowork**: fully local — `…/local-agent-mode-sessions/<org>/<user>/local_<id>/audit.jsonl`
  (with sibling `local_<id>.json` metadata for title/recency).
- **Code**: `…/claude-code-sessions/<org>/<user>/local_<id>.json` holds metadata only; the transcript is
  resolved via its `cliSessionId` + `cwd` to `~/.claude/projects/<project-key>/<cliSessionId>.jsonl`.

Sessions are converted to markdown with a handoff prompt that helps the receiving AI pick up where you left off.

## MCP Resources

In addition to tools, Handoff exposes these resource URIs:

- `handoff://claude-last-session`
- `handoff://codex-last-session`
- `handoff://gemini-last-session`
- `handoff://cursor-agent-last-session`
- `handoff://claude-cowork-last-session`
- `handoff://claude-code-last-session`

## Development

```bash
# Clone the repo
git clone https://github.com/trevhud/handoff.git
cd handoff

# Install dependencies
npm install

# Run tests
npm test

# Run linter
npm run lint

# Preview sessions (prints to stdout)
npm run preview
```

## CLI

`handoff` is installed as a CLI via the package `bin` entry. It can be used directly to list and fetch sessions for agents.

List sessions for a folder:
```bash
handoff list --folder ~/Code/your-project --cli codex --limit 5
```

Fetch a session by id:
```bash
handoff get --folder ~/Code/your-project --cli codex --session-id /path/to/session.jsonl
```

Get latest session for current cwd:
```bash
handoff latest --cli codex
```

Get the latest Claude desktop-app session (Chat / Cowork / Code). `--folder` is optional for these —
omit it to get the newest across all folders and both accounts; add `--account work|personal` to narrow:
```bash
handoff latest --cli cowork
handoff latest --cli claude-code --account work
handoff latest --cli chat --account personal
handoff list --cli cowork --limit 5
```

Use `--json` for machine-readable output. Use `--max-tokens` to truncate long session output.

### Testing MCP Protocol

```bash
# Quick loopback test
echo '{"jsonrpc":"2.0","id":1,"method":"initialize"}' | node handoff.js
```

## Project Structure

```
handoff/
├── handoff.js                # MCP server (STDIO/HTTP) + CLI entry point
├── lib/
│   ├── utils.js              # Shared utilities (paths, markdown, truncation)
│   ├── cli.js                # CLI command dispatch (list/get/latest)
│   ├── session-ops.js        # Shared list/get core for MCP + CLI
│   ├── claude.js             # Claude Code session extraction
│   ├── codex.js              # Codex CLI session extraction
│   ├── gemini.js             # Gemini CLI session extraction
│   ├── cursor-agent.js       # Cursor Agent session extraction
│   ├── chatgpt.js            # ChatGPT Desktop session extraction
│   ├── cookies.js            # macOS Keychain cookie decryption
│   ├── claude-app.js         # Claude desktop account discovery (work/personal)
│   ├── claude-desktop.js     # Claude Desktop Chat (claude.ai) reader
│   ├── cowork.js             # Claude Cowork (agent mode) reader
│   ├── claude-code-desktop.js# Claude Code (desktop) session index
│   └── external-save.js      # save_session export for inbound handoff
└── test-mcp.js               # Integration tests
```

## License

MIT
