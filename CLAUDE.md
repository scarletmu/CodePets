# claudePets

A physical "pet" (ESP32 + a screen) that reacts to Claude Code's working state: **idle / running / waiting-for-confirmation**. The device contract is display-agnostic; the concrete board, display, and pins live in [`docs/25-hardware`](docs/25-hardware/README.md).

## Architecture

Three decoupled stages, because Claude Code hooks are short-lived subprocesses that cannot hold a persistent BLE connection:

```
Claude Code ──hooks──▶ emit-state.js ──HTTP:41973──▶ daemon ──transport──▶ pet
                       (derive state)   (state machine,    ├─ mock: terminal pet
                                          dedup+debounce)    └─ ble:  ESP32 (display)
```

| Dir | Role |
|---|---|
| `plugin/` | Claude Code plugin (pure JS, zero deps). Maps hook events → high-level state, POSTs to daemon, exits 0. Fail-silent — never blocks Claude. |
| `daemon/` | Node bridge (**TypeScript**). HTTP server → `StateMachine` (dedup + debounce) → pluggable `Transport` (`mock` / `ble`). |
| `firmware/` | ESP32 Arduino, NimBLE peripheral. Advertises `claudePets`, exposes a State characteristic; on write renders a face on its display. |

Docs are numbered under [`docs/`](docs/README.md) (see that index + governance rules). Key entries: [`20-architecture`](docs/20-architecture/README.md) (data flow), [`30-design`](docs/30-design/README.md) (state machine, low-frequency principle, animation/layers), [`40-api`](docs/40-api/README.md) (wire contract — **single source of truth**), [`25-hardware`](docs/25-hardware/README.md) (board/display/pins/flashing — **device-specific details live here, not in this file**), [`50-deployment`](docs/50-deployment/README.md) (config + plugin install), [`60-operations`](docs/60-operations/README.md) + [`70-troubleshooting`](docs/70-troubleshooting/README.md) (run/logs/troubleshooting), [`80-decisions`](docs/80-decisions/README.md) (ADRs).

## Protocol (essentials)

States and BLE byte codes (synced across `docs/40-api/README.md` + `daemon/src/config.ts` + `firmware/claudePets.ino`):

| State | Byte | Meaning |
|---|---|---|
| `IDLE` | `0x00` | waiting for next user input |
| `RUNNING` | `0x01` | processing / running a tool |
| `WAITING` | `0x02` | needs permission / response |
| `OFFLINE` | `0xFF` | session ended / daemon exiting |

- **hook → daemon:** `POST /state` to `127.0.0.1:41973`, body `{state, event?, sessionId?, toolName?, ts?}`. `GET /health` → `{ok, state, transport}`.
- **Event → state** (`plugin/hooks/emit-state.js`): `UserPromptSubmit`/`PreToolUse`/`PostToolUse`→RUNNING; `Stop`/`SessionStart`→IDLE; `SessionEnd`→OFFLINE; `Notification`→WAITING (or IDLE on idle marker).
- **daemon → ESP32 (BLE GATT):** daemon = central, ESP32 = peripheral `claudePets`. Service `6b9a0001-7e4c-4a5b-9c2d-1f3e5a7c9b00`, State char `6b9a0002-…` (Write + Notify), single state byte, written only on transition.

## Key behaviors

- **`StateMachine`** (`daemon/src/state.ts`): emits only on real transitions (dedup) so rapid `PreToolUse`/`PostToolUse` RUNNING events don't flood BLE. Optional debounce (`CLAUDE_PETS_DEBOUNCE_MS`, default 120; `timer.unref()`, last-write-wins).
- **Transport loading** (`daemon/src/index.ts`): `ble` is lazy-required and falls back to `mock` on failure. `@abandonware/noble` is an `optionalDependency`.
- **macOS launchd supervision:** `daemon/scripts/install-launchd.sh` builds `dist/`, writes `~/Library/LaunchAgents/com.claudepets.daemon.plist`, runs `node dist/index.js` with `CLAUDE_PETS_TRANSPORT=ble`, and enables login start + crash restart.
- **Fail-silent hook:** `emit-state.js` swallows all errors (daemon down, timeout) and exits 0; reads both snake_case and camelCase payload keys.
- **Animation mechanism (designed, not yet implemented):** the wire stays transition-only — animation is **device-local**. A per-state descriptor (`frames`/`iconFrames`/`periodMs`/`loop`/`reactions.onEnter`) drives a firmware frame clock in `loop()`. Basis: RUNNING/WAITING loop ~2–3 fps, IDLE breathes ~0.3 fps, OFFLINE static (no clock). Layers on one `(state, frame)` clock: background/pen · **protagonist** (pet sprite → future character, drop-in via `renderProtagonist`) · state icon. Descriptor table is a cross-end contract like the layout (`tools/preview/` ↔ firmware). Full design in `docs/30-design/README.md` 动画与图层机制 (decision: ADR-0003); refresh budget in `docs/25-hardware/README.md`.

## Commands

```bash
# daemon (mock terminal pet)
cd daemon && npm install && npm run dev   # tsx hot-reload; or: npm run build && npm start
cd daemon && npm test                     # ~50 cases; node --test via tsx loader
cd daemon && npm run typecheck            # tsc --noEmit
cd daemon && npm run service:install      # macOS launchd user agent, default transport=ble
cd daemon && npm run service:status       # launchd state + daemon /health
cd daemon && npm run service:uninstall    # stop and remove launchd user agent

# plugin (pure JS)
cd plugin && npm test                     # ~12 cases; node --test

# manual delivery check
curl -s localhost:41973/health
curl -s -XPOST localhost:41973/state -d '{"state":"RUNNING","toolName":"Bash"}'

# ble mode (after hardware arrives)
cd daemon && CLAUDE_PETS_TRANSPORT=ble npm run dev
```

## Config (env vars)

| Var | Default | Notes |
|---|---|---|
| `CLAUDE_PETS_HOST` | `127.0.0.1` | daemon bind/host |
| `CLAUDE_PETS_PORT` | `41973` | hook and daemon must match |
| `CLAUDE_PETS_TRANSPORT` | `mock` | `mock` or `ble` |
| `CLAUDE_PETS_DEVICE` | `claudePets` | ble device-name filter |
| `CLAUDE_PETS_DEBOUNCE_MS` | `120` | transition debounce window |
| `CLAUDE_PETS_CLAUDE_HISTORY` | `~/Library/Application Support/com.steipete.codexbar/history/claude.json` | CodexBar Claude usage history |
| `CLAUDE_PETS_USAGE_POLL_MS` | `60000` | local usage polling interval; file-only, no network |

## Conventions & status

- **Zero extra deps.** Tests use built-in `node:test`; daemon loads TS via `tsx`. ble transport is tested with an **injected fake noble** — no real hardware. Both `index.ts` and `emit-state.js` guard main logic behind `require.main === module` so tests require them side-effect-free.
- **daemon is TypeScript** (typed contracts, growing logic); **hook stays plain JS** (hot path, install-and-run, no build step). The protocol is a cross-process wire contract — kept in sync at both ends, not via a shared package.
- **Current stage:** `plugin → daemon → mock` path works and is tested. The real hardware path is also verified on the ESP32-S3 reference board: firmware flashed, BLE advertising + GATT + state-byte reception, daemon `ble` transport via `@abandonware/noble`, and **ST7305 screen rendering all work end-to-end** (`plugin → daemon → noble BLE → ESP32 → ST7305`). Note: early firmware wrongly assumed an I2C SSD1306 OLED; the real board is an SPI **ST7305** reflective LCD (300×400, driven via U8g2), now ported and working. The plugin ships as a **local marketplace** (`.claude-plugin/marketplace.json`, marketplace `codepets` → plugin `claude-pets`); installed into Claude Code via `/plugin install claude-pets@codepets` and verified delivering live session-state transitions to the running daemon (install steps in `docs/50-deployment/README.md`).
- **Usage display:** daemon reads CodexBar's local Claude history file and sends compact BLE usage payloads. The 5-hour window is displayed as **5H LIMIT**, not `SESSION`; the second gauge is **WEEKLY**. claudePets does not issue its own usage network requests.
- **Open question:** the `Notification` hook serves both "needs permission" and "idle reminder"; the distinguishing payload field is unconfirmed until real-device testing. `Notification` defaults to `WAITING`.
- **Editing the protocol** (state names, byte codes, UUIDs) requires updating all three: `docs/40-api/README.md`, `daemon/src/config.ts`, `firmware/claudePets.ino`.
