#!/bin/bash
# Uninstall handoff MCP HTTP server LaunchAgent

PLIST_NAME="com.handoff.mcp"
PLIST_DEST="$HOME/Library/LaunchAgents/$PLIST_NAME.plist"

echo "Uninstalling handoff MCP server..."

# Stop and unload the service
if launchctl list | grep -q "$PLIST_NAME"; then
    echo "Stopping service..."
    launchctl unload "$PLIST_DEST" 2>/dev/null || true
fi

# Remove the plist
if [ -f "$PLIST_DEST" ]; then
    rm "$PLIST_DEST"
    echo "✓ LaunchAgent removed"
else
    echo "LaunchAgent not found (may not have been installed)"
fi

echo "Done."
