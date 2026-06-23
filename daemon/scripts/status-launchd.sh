#!/usr/bin/env bash
set -euo pipefail

LABEL="com.claudepets.daemon"
PLIST_PATH="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/claudePets"
USER_ID="$(id -u)"
SERVICE_TARGET="gui/$USER_ID/$LABEL"
PORT="${CLAUDE_PETS_PORT:-41973}"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "launchd status is only supported on macOS." >&2
  exit 1
fi

if [ -f "$PLIST_PATH" ]; then
  echo "plist: $PLIST_PATH"
else
  echo "plist: missing"
fi

if launchctl print "$SERVICE_TARGET" >/dev/null 2>&1; then
  echo "launchd: loaded"
  launchctl print "$SERVICE_TARGET" | awk '/state =|pid =|last exit code =/ { print "  " $0 }'
else
  echo "launchd: not loaded"
fi

if command -v curl >/dev/null 2>&1; then
  echo -n "health: "
  curl -fsS --max-time 1 "http://127.0.0.1:$PORT/health" || true
  echo
fi

echo "logs: $LOG_DIR/daemon.out.log"
