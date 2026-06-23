#!/usr/bin/env bash
set -euo pipefail

LABEL="com.claudepets.daemon"
PLIST_PATH="$HOME/Library/LaunchAgents/$LABEL.plist"
USER_ID="$(id -u)"
SERVICE_TARGET="gui/$USER_ID/$LABEL"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "launchd uninstall is only supported on macOS." >&2
  exit 1
fi

if launchctl print "$SERVICE_TARGET" >/dev/null 2>&1; then
  launchctl bootout "$SERVICE_TARGET" >/dev/null 2>&1 || true
fi

if [ -f "$PLIST_PATH" ]; then
  launchctl bootout "gui/$USER_ID" "$PLIST_PATH" >/dev/null 2>&1 || true
  rm "$PLIST_PATH"
fi

echo "Uninstalled $LABEL"
