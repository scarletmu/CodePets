#!/usr/bin/env bash
set -euo pipefail

LABEL="com.claudepets.daemon"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DAEMON_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PLIST_DIR="$HOME/Library/LaunchAgents"
LOG_DIR="$HOME/Library/Logs/claudePets"
PLIST_PATH="$PLIST_DIR/$LABEL.plist"
USER_ID="$(id -u)"
SERVICE_TARGET="gui/$USER_ID/$LABEL"

NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
TRANSPORT="${CLAUDE_PETS_TRANSPORT:-ble}"
HOST="${CLAUDE_PETS_HOST:-127.0.0.1}"
PORT="${CLAUDE_PETS_PORT:-41973}"
DEVICE="${CLAUDE_PETS_DEVICE:-claudePets}"
DEBOUNCE_MS="${CLAUDE_PETS_DEBOUNCE_MS:-120}"
ACTIVE_TTL_MS="${CLAUDE_PETS_ACTIVE_TTL_MS:-600000}"
IDLE_TTL_MS="${CLAUDE_PETS_IDLE_TTL_MS:-3600000}"
DEFAULT_CLAUDE_HISTORY="$HOME/Library/Application Support/com.steipete.codexbar/history/claude.json"
CLAUDE_HISTORY="${CLAUDE_PETS_CLAUDE_HISTORY:-$DEFAULT_CLAUDE_HISTORY}"
if [ -z "${CLAUDE_PETS_CLAUDE_HISTORY:-}" ] && [ -n "${CLAUDE_PETS_CODEXBAR_HISTORY:-}" ]; then
  case "$CLAUDE_PETS_CODEXBAR_HISTORY" in
    */codex.json) ;;
    *) CLAUDE_HISTORY="$CLAUDE_PETS_CODEXBAR_HISTORY" ;;
  esac
fi
USAGE_POLL_MS="${CLAUDE_PETS_USAGE_POLL_MS:-60000}"

xml_escape() {
  local value="$1"
  value=${value//&/&amp;}
  value=${value//</&lt;}
  value=${value//>/&gt;}
  value=${value//\"/&quot;}
  value=${value//\'/&apos;}
  printf '%s' "$value"
}

if [ "$(uname -s)" != "Darwin" ]; then
  echo "launchd install is only supported on macOS." >&2
  exit 1
fi

if [ -z "$NODE_BIN" ]; then
  echo "node was not found in PATH. Install Node.js or set NODE_BIN=/absolute/path/to/node." >&2
  exit 1
fi

if [ ! -d "$DAEMON_DIR/node_modules" ]; then
  echo "daemon/node_modules is missing. Run 'npm install' in daemon/ first." >&2
  exit 1
fi

if [ "$TRANSPORT" = "ble" ] && [ ! -e "$DAEMON_DIR/node_modules/@abandonware/noble" ]; then
  echo "BLE transport requested, but @abandonware/noble is missing. Run 'npm install' in daemon/." >&2
  exit 1
fi

cd "$DAEMON_DIR"
npm run build

mkdir -p "$PLIST_DIR" "$LOG_DIR"

if launchctl print "$SERVICE_TARGET" >/dev/null 2>&1; then
  launchctl bootout "$SERVICE_TARGET" >/dev/null 2>&1 || true
fi

if [ -f "$PLIST_PATH" ]; then
  launchctl bootout "gui/$USER_ID" "$PLIST_PATH" >/dev/null 2>&1 || true
fi

cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$(xml_escape "$LABEL")</string>

  <key>ProgramArguments</key>
  <array>
    <string>$(xml_escape "$NODE_BIN")</string>
    <string>$(xml_escape "$DAEMON_DIR/dist/index.js")</string>
  </array>

  <key>WorkingDirectory</key>
  <string>$(xml_escape "$DAEMON_DIR")</string>

  <key>EnvironmentVariables</key>
  <dict>
    <key>CLAUDE_PETS_HOST</key>
    <string>$(xml_escape "$HOST")</string>
    <key>CLAUDE_PETS_PORT</key>
    <string>$(xml_escape "$PORT")</string>
    <key>CLAUDE_PETS_TRANSPORT</key>
    <string>$(xml_escape "$TRANSPORT")</string>
    <key>CLAUDE_PETS_DEVICE</key>
    <string>$(xml_escape "$DEVICE")</string>
    <key>CLAUDE_PETS_DEBOUNCE_MS</key>
    <string>$(xml_escape "$DEBOUNCE_MS")</string>
    <key>CLAUDE_PETS_ACTIVE_TTL_MS</key>
    <string>$(xml_escape "$ACTIVE_TTL_MS")</string>
    <key>CLAUDE_PETS_IDLE_TTL_MS</key>
    <string>$(xml_escape "$IDLE_TTL_MS")</string>
    <key>CLAUDE_PETS_CLAUDE_HISTORY</key>
    <string>$(xml_escape "$CLAUDE_HISTORY")</string>
    <key>CLAUDE_PETS_USAGE_POLL_MS</key>
    <string>$(xml_escape "$USAGE_POLL_MS")</string>
  </dict>

  <key>RunAtLoad</key>
  <true/>

  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>

  <key>ProcessType</key>
  <string>Background</string>

  <key>StandardOutPath</key>
  <string>$(xml_escape "$LOG_DIR/daemon.out.log")</string>

  <key>StandardErrorPath</key>
  <string>$(xml_escape "$LOG_DIR/daemon.err.log")</string>
</dict>
</plist>
PLIST

plutil -lint "$PLIST_PATH" >/dev/null

launchctl bootstrap "gui/$USER_ID" "$PLIST_PATH"
launchctl enable "$SERVICE_TARGET"
launchctl kickstart -k "$SERVICE_TARGET"

echo "Installed and started $LABEL"
echo "plist: $PLIST_PATH"
echo "logs:  $LOG_DIR/daemon.out.log"
