#!/bin/bash
# Install handoff MCP HTTP server as a LaunchAgent (auto-starts on login)

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HANDOFF_DIR="$(dirname "$SCRIPT_DIR")"
PLIST_NAME="com.handoff.mcp"
PLIST_SRC="$HANDOFF_DIR/$PLIST_NAME.plist"
PLIST_DEST="$HOME/Library/LaunchAgents/$PLIST_NAME.plist"

# Find node path
NODE_PATH=$(which node)
if [ -z "$NODE_PATH" ]; then
    echo "Error: node not found in PATH"
    exit 1
fi

echo "Installing handoff MCP server..."
echo "  Node: $NODE_PATH"
echo "  Handoff: $HANDOFF_DIR"

# Create LaunchAgents directory if needed
mkdir -p "$HOME/Library/LaunchAgents"

# Stop existing service if running
if launchctl list | grep -q "$PLIST_NAME"; then
    echo "Stopping existing service..."
    launchctl unload "$PLIST_DEST" 2>/dev/null || true
fi

# Create plist with correct paths
cat > "$PLIST_DEST" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$PLIST_NAME</string>
    <key>ProgramArguments</key>
    <array>
        <string>$NODE_PATH</string>
        <string>$HANDOFF_DIR/handoff.js</string>
        <string>--http</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/tmp/handoff-mcp.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/handoff-mcp.log</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    </dict>
</dict>
</plist>
EOF

# Load the service
echo "Starting service..."
launchctl load "$PLIST_DEST"

# Verify it's running
sleep 1
if curl -s http://127.0.0.1:3179/health > /dev/null 2>&1; then
    echo ""
    echo "✓ Handoff MCP server installed and running!"
    echo "  URL: http://127.0.0.1:3179"
    echo "  Logs: /tmp/handoff-mcp.log"
    echo ""
    echo "Add this URL to ChatGPT Desktop's MCP settings:"
    echo "  http://127.0.0.1:3179/mcp"
else
    echo ""
    echo "Warning: Service installed but may not be running yet."
    echo "Check logs: tail -f /tmp/handoff-mcp.log"
fi
