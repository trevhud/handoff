# Handoff

[![CI](https://github.com/trevhud/handoff/actions/workflows/ci.yml/badge.svg)](https://github.com/trevhud/handoff/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/handoff-mcp.svg)](https://www.npmjs.com/package/handoff-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A lightweight MCP server that enables seamless context handoff between Claude Code, Codex CLI, Gemini CLI, and Cursor Agent. Pick up exactly where you left off when switching between AI coding assistants.

## Why Handoff?

When working on a project, you might start with Claude Code, then switch to Codex for a specific task, or try Gemini for a different perspective. Each switch normally means losing all the context from your previous session.

Handoff solves this by exposing your recent session history as MCP tools, letting any AI CLI instantly catch up on what you've been working on.

## Install

```bash
npm install -g handoff-mcp
```

Or run directly with npx:

```bash
npx handoff-mcp --preview
```

## Quick Start

### Add to Claude Code

Add to your `~/.claude.json`:

```json
{
  "mcpServers": {
    "handoff": {
      "command": "npx",
      "args": ["-y", "handoff-mcp"]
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
      "command": "npx",
      "args": ["-y", "handoff-mcp"]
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

### Cross-Project Tool

| Tool | Description |
|------|-------------|
| `get_session_from_folder` | Pull session context from a different project folder |
| `list_sessions_from_folder` | List recent sessions from a different project folder for selection |

**Parameters for `get_session_from_folder`:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `folder_path` | string | Yes | Path to project folder (absolute, `~/...`, or relative) |
| `cli_type` | string | Yes | `"claude"`, `"codex"`, `"gemini"`, or `"cursor"` |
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
| `cli_type` | string | Yes | `"claude"`, `"codex"`, `"gemini"`, or `"cursor"` |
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

Sessions are converted to markdown with a handoff prompt that helps the receiving AI pick up where you left off.

## MCP Resources

In addition to tools, Handoff exposes these resource URIs:

- `handoff://claude-last-session`
- `handoff://codex-last-session`
- `handoff://gemini-last-session`
- `handoff://cursor-agent-last-session`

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

Use `--json` for machine-readable output. Use `--max-tokens` to truncate long session output.

### Testing MCP Protocol

```bash
# Quick loopback test
echo '{"jsonrpc":"2.0","id":1,"method":"initialize"}' | node handoff.js
```

## Project Structure

```
handoff/
├── handoff.js          # Main MCP server entry point
├── lib/
│   ├── utils.js        # Shared utilities
│   ├── claude.js       # Claude Code session extraction
│   ├── codex.js        # Codex CLI session extraction
│   ├── gemini.js       # Gemini CLI session extraction
│   └── cursor-agent.js # Cursor Agent session extraction
└── test-mcp.js         # Integration tests
```

## License

MIT
