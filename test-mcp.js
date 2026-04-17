#!/usr/bin/env node
/**
 * Simple test script to verify MCP server is working correctly.
 * Run this to test if the server responds properly to MCP requests.
 */

const { spawn } = require('child_process');
const path = require('path');

const serverPath = path.join(__dirname, 'handoff.js');

console.log('Testing MCP server:', serverPath);
console.log('---\n');

const server = spawn('node', [serverPath], {
  stdio: ['pipe', 'pipe', 'pipe'],
});

let stdout = '';

server.stdout.on('data', (data) => {
  stdout += data.toString();
  const lines = stdout.split('\n').filter(l => l.trim());
  lines.forEach(line => {
    if (line.trim()) {
      try {
        const parsed = JSON.parse(line);
        console.log('✓ Response:', JSON.stringify(parsed, null, 2));
      } catch {
        // Not JSON, might be partial
      }
    }
  });
  stdout = lines.length > 0 ? lines[lines.length - 1] : '';
});

server.stderr.on('data', (data) => {
  process.stderr.write(data);
});

// Send initialize request
console.log('1. Sending initialize request...');
const initRequest = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'test-client', version: '1.0.0' },
  },
};
server.stdin.write(JSON.stringify(initRequest) + '\n');

setTimeout(() => {
  // Send tools/list request
  console.log('\n2. Sending tools/list request...');
  const toolsListRequest = {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
  };
  server.stdin.write(JSON.stringify(toolsListRequest) + '\n');

  setTimeout(() => {
    // Send tools/call request for get_gemini_session
    console.log('\n3. Sending tools/call get_gemini_session request...');
    const toolCallRequest = {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'get_gemini_session',
      },
    };
    server.stdin.write(JSON.stringify(toolCallRequest) + '\n');

    setTimeout(() => {
      // Send tools/call request for get_cursor_agent_session
      console.log('\n4. Sending tools/call get_cursor_agent_session request...');
      const cursorCallRequest = {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'get_cursor_agent_session',
        },
      };
      server.stdin.write(JSON.stringify(cursorCallRequest) + '\n');

      setTimeout(() => {
        // Send shutdown
        console.log('\n5. Sending shutdown request...');
        const shutdownRequest = {
          jsonrpc: '2.0',
          id: 5,
          method: 'shutdown',
        };
        server.stdin.write(JSON.stringify(shutdownRequest) + '\n');

        setTimeout(() => {
          server.kill();
          process.exit(0);
        }, 500);
      }, 500);
    }, 500);
  }, 500);
}, 500);
