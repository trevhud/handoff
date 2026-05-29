#!/usr/bin/env node
/**
 * Integration test for the Handoff MCP server.
 *
 * Spawns the server over STDIO, drives the MCP protocol, and asserts on the
 * responses. Deterministic and local-filesystem only: session readers may
 * return real content or a placeholder depending on the machine, so we assert
 * on protocol shape (tools registered, content is text) rather than specific
 * session text.
 */

const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');

const serverPath = path.join(__dirname, 'handoff.js');

const server = spawn('node', [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });

const responses = new Map();
let buffer = '';

server.stdout.on('data', (data) => {
  buffer += data.toString();
  const lines = buffer.split('\n');
  buffer = lines.pop();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && msg.id !== null) responses.set(msg.id, msg);
    } catch {
      // ignore non-JSON lines
    }
  }
});

server.stderr.on('data', () => { /* server logs to stderr; ignore */ });

function send(obj) {
  server.stdin.write(JSON.stringify(obj) + '\n');
}

async function request(id, method, params) {
  send({ jsonrpc: '2.0', id, method, params });
  const deadline = Date.now() + 5000;
  while (!responses.has(id)) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for response id=${id} (${method})`);
    await new Promise(r => setTimeout(r, 25));
  }
  return responses.get(id);
}

function toolText(resp) {
  assert.ok(resp.result, `expected result for ${JSON.stringify(resp)}`);
  const content = resp.result.content;
  assert.ok(Array.isArray(content) && content[0], 'expected content array');
  assert.strictEqual(content[0].type, 'text', 'expected text content');
  assert.strictEqual(typeof content[0].text, 'string', 'expected text string');
  assert.ok(content[0].text.length > 0, 'expected non-empty text');
  return content[0].text;
}

async function run() {
  // 1. initialize
  const init = await request(1, 'initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'test-client', version: '1.0.0' },
  });
  assert.ok(init.result?.serverInfo?.name, 'initialize should return serverInfo');
  console.log('✓ initialize');

  // 2. tools/list — assert all expected tools (including the desktop surfaces) are registered
  const list = await request(2, 'tools/list');
  const names = (list.result?.tools || []).map(t => t.name);
  const expected = [
    'get_claude_session',
    'get_codex_session',
    'get_gemini_session',
    'get_claude_desktop_session',
    'get_claude_cowork_session',
    'get_claude_code_session',
    'get_chatgpt_session',
    'get_cursor_agent_session',
    'get_session_from_folder',
    'list_sessions_from_folder',
    'save_session',
  ];
  for (const name of expected) {
    assert.ok(names.includes(name), `tools/list missing ${name}`);
  }
  // The folder tools must NOT require folder_path — cowork/claude-code support
  // folder-agnostic calls, and a schema-validating client would otherwise
  // reject exactly those. Both must also advertise the account property.
  for (const name of ['get_session_from_folder', 'list_sessions_from_folder']) {
    const tool = list.result.tools.find(t => t.name === name);
    assert.ok(!(tool.inputSchema.required || []).includes('folder_path'),
      `${name} should not require folder_path`);
    assert.ok(tool.inputSchema.properties.account,
      `${name} should expose an account property`);
  }
  console.log(`✓ tools/list (${names.length} tools, folder tools schema-correct)`);

  // 3. cowork surface — returns markdown text (real session or placeholder)
  toolText(await request(3, 'tools/call', { name: 'get_claude_cowork_session' }));
  console.log('✓ get_claude_cowork_session');

  // 4. desktop Code surface
  toolText(await request(4, 'tools/call', { name: 'get_claude_code_session' }));
  console.log('✓ get_claude_code_session');

  // 5. folder-agnostic listing for a desktop surface (no folder_path)
  toolText(await request(5, 'tools/call', {
    name: 'list_sessions_from_folder',
    arguments: { cli_type: 'cowork' },
  }));
  console.log('✓ list_sessions_from_folder (cowork, no folder)');

  // 6. resources/list includes the new desktop-surface URIs
  const res = await request(6, 'resources/list');
  const uris = (res.result?.resources || []).map(r => r.uri);
  assert.ok(uris.includes('handoff://claude-cowork-last-session'), 'missing cowork resource');
  assert.ok(uris.includes('handoff://claude-code-last-session'), 'missing code resource');
  console.log('✓ resources/list');

  console.log('\nAll checks passed.');
}

run()
  .then(() => { server.kill(); process.exit(0); })
  .catch((err) => {
    console.error('\n✗ Test failed:', err.message);
    server.kill();
    process.exit(1);
  });
