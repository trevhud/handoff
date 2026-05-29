# Repository Guidelines

## Project Structure

- `handoff.js`: main MCP server entry point and CLI (`handoff` bin).
- `lib/`: implementation modules for each supported assistant and shared helpers:
  - `claude.js`, `claude-desktop.js`, `cowork.js`, `claude-code-desktop.js`, `codex.js`, `gemini.js`, `chatgpt.js`, `cursor-agent.js`
  - `claude-app.js` (desktop account discovery), `utils.js`, `cli.js`, `session-ops.js`, `cookies.js`, `external-save.js`
- `scripts/`: install/uninstall helpers for running Handoff as a service.
- `test-mcp.js`: integration-style tests that exercise MCP protocol.
- `eslint.config.js`: repository-wide lint configuration.

## Build, Test, and Development Commands

Run from repo root:

- `npm install`: install dependencies.
- `npm test`: runs `test-mcp.js` to validate MCP behavior.
- `npm run lint`: lint all `.js` files with ESLint.
- `npm run lint:fix`: auto-fix lint issues where possible.
- `npm run preview`: prints latest sessions to stdout (no server).
- `npm run http`: starts an HTTP MCP server on the default port.
- `npm run tunnel`: exposes local server via ngrok (requires ngrok installed).
- `npm run install-service` / `npm run uninstall-service`: install/remove macOS service.

## Coding Style & Naming Conventions

- JavaScript (CommonJS), Node >= 18.
- 2‑space indentation, single quotes, semicolons required.
- Prefer `const`/`let`, no `var`, strict equality (`===`).
- File/module names are lower‑case with hyphens only for multiword tools (e.g., `claude-desktop.js`).
- Keep helpers in `lib/utils.js`; avoid duplicating path/glob logic.

## Testing Guidelines

- Tests are lightweight and integration-focused in `test-mcp.js`.
- Add new cases near related sections; keep tests deterministic and local‑filesystem only.
- Name new test helpers with `test*` or `assert*` prefixes.

## Commit & Pull Request Guidelines

- No established commit history yet; use clear, imperative messages (e.g., `Add ChatGPT session reader`).
- Prefer Conventional Commits when possible (`feat:`, `fix:`, `chore:`).
- PRs should include: a short summary, rationale, and any manual verification steps (example CLI output or MCP call).

## Security & Configuration Notes

- The server reads user session files under `~/.claude/`, `~/.codex/`, `~/.gemini/`, and `~/.cursor/`; never log or commit real user transcripts.
- Be careful when changing file‑system globs or home‑dir paths; add/adjust tests accordingly.
