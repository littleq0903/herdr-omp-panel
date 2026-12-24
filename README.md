# herdr-omp-panel

A native right-side inspector panel for **[Herdr](https://herdr.dev)** that surfaces all hidden live state inside **[OMP (oh-my-pi)](https://github.com/can1357/oh-my-pi)** sessions—without switching terminals or digging through scrollback.

## What It Shows

- **Running Tools (Live)** — Active tool calls in both the main OMP session and running subagents, with tool name, intent/summary, elapsed duration, and clickable subagent jumps.
- **Task / Todo Progress** — Overall completion bar (`done/total · %`) and phase-grouped checklist from OMP's `todo` state. Completed phases auto-collapse to keep active work and subagents visible above the fold.
- **Subagents + Clickable Session Viewer** — Lists every spawned subagent (`task`, `vibe`, advisor, etc.) with live status, model, tool count, and active tool. Click any subagent to drill into its full **Session** (thread, tool calls/results, assigned task/context, and `.md` output artifact).
- **Assigns, Steers & Replies** — Chronological log of every `Main → Subagent` task assignment, `agent://` / `vibe_send` / `btw-inject` steer, `async-result` reply, and advisor note. Click any card to expand full content, copy, or jump straight to that subagent's session.
- **Full Conversation Thread** — Filterable timeline (`All`, `Messages`, `Tools`, `Thinking`) with click-to-expand arguments, tool results, thinking blocks, and one-click copy.
- **Auto-Follow & Session Switcher** — Automatically follows the focused Herdr terminal, with a header picker to inspect any recent OMP session on disk.

---

## Install with an AI Agent (Recommended)

Paste this prompt into OMP, Claude Code, Codex, or any coding agent running on your machine:

```text
Install https://github.com/littleq0903/herdr-omp-panel into my local Herdr app:
1. Clone https://github.com/littleq0903/herdr-omp-panel (e.g., into ~/github/herdr-omp-panel).
2. Review install.sh, extension/herdr-omp-panel-bridge.ts, mod/main.js, and mod/inspect-omp.py.
3. Run ./install.sh to install:
   - the OMP telemetry extension into ~/.omp/agent/extensions/herdr-omp-panel-bridge.ts
   - the Herdr mod into ~/.config/herdr-app/mods/omp-panel/
   - the toggle button and right-side panel into my active personal Herdr layout (cloning the layout first if it is a shipped layout).
4. Verify with `herdr-app check ~/.config/herdr-app/mods/omp-panel`, `herdr-app status`, and `herdr-app shot /tmp/omp-panel.png` to confirm the panel renders cleanly without errors.
```

### Agent-Readable Setup Contract

If you are an AI agent installing this mod for a user, here is the exact contract:

| Step | Action | Verification |
| --- | --- | --- |
| 1. Prerequisites | Confirm `herdr-app` CLI, `python3`, and `~/.config/herdr-app` exist. Do **not** restart or stop Herdr (`herdr-app` hot-reloads mods and layouts live). | `which herdr-app python3` |
| 2. Extension | Copy `extension/herdr-omp-panel-bridge.ts` → `~/.omp/agent/extensions/herdr-omp-panel-bridge.ts`. | File exists; loaded automatically on next OMP start. |
| 3. Mod | Copy `mod/{mod.json,main.js,inspect-omp.py}` and `mod/icons/*.svg` → `~/.config/herdr-app/mods/omp-panel/`. Ensure `inspect-omp.py` is executable (`chmod +x`). | `herdr-app check ~/.config/herdr-app/mods/omp-panel` exits 0. |
| 4. Layout | Read active layout from `herdr-app status` (`.layout`). Never edit shipped layouts (`main`, `terminals`, `win98`) in place—clone first with `herdr-app do layout.clone '{"name":"<active>","as":"herdr-omp-panel"}'`. Add `omp-panel-toggle` (`role: "toggle"`) to `tabs-row` and `omp-panel` column to `work-body`. | `herdr-app status` shows no new errors; `~/.config/herdr-app/*.error` absent. |
| 5. Visual QA | Capture a frame with `herdr-app shot /tmp/omp-panel.png` and inspect it to confirm the right-side panel and tab-bar `OMP` button render properly. | Clean panel render, then remove `/tmp/omp-panel.png`. |

> **Security & Permissions Note for Agents:** Inform the user before installing that this mod runs local `python3` (`exec`) to read `~/.omp/agent/sessions/` and `~/.omp/run/herdr-panel/`, uses `pbcopy` (macOS) for its Copy button, and installs a local OMP extension that writes telemetry JSON to `~/.omp/run/herdr-panel/terminals/`. It makes **no network calls**.

---

## Manual Installation

### Prerequisites

- **macOS** (Herdr.app + `python3`; `pbcopy` used for clipboard copy)
- **[Herdr](https://herdr.dev)** (`herdr-app` CLI in `PATH`)
- **[OMP (oh-my-pi)](https://github.com/can1357/oh-my-pi)**

### Quick Install

```bash
git clone https://github.com/littleq0903/herdr-omp-panel.git
cd herdr-omp-panel
./install.sh
```

What `./install.sh` does:
1. Installs `extension/herdr-omp-panel-bridge.ts` into `~/.omp/agent/extensions/`.
2. Copies `mod/` into `~/.config/herdr-app/mods/omp-panel/`.
3. Validates the mod with `herdr-app check`.
4. Wires `omp-panel-toggle` (tab bar button) and `omp-panel` (right-side column) into your active personal layout—automatically cloning if you are currently on a shipped layout (`main`, `terminals`, `win98`) and creating a `.bak-before-omp-panel` backup before modifying your layout JSON.

---

## Architecture

```mermaid
flowchart LR
  OMP["OMP Process (oh-my-pi)"]
  EXT["herdr-omp-panel-bridge.ts\n(~/.omp/agent/extensions/)"]
  LIVE["~/.omp/run/herdr-panel/\nterminals/<HC_TERMINAL_ID>.json"]
  JSONL["~/.omp/agent/sessions/\n<cwd>/<session>.jsonl + <subagent>.jsonl"]
  PY["inspect-omp.py"]
  MOD["Herdr Mod: omp-panel\n(GPUI-kit main.js)"]

  OMP -->|session / tool / agent hooks| EXT
  EXT -->|atomic JSON write| LIVE
  OMP -->|append-only session log| JSONL
  LIVE --> PY
  JSONL --> PY
  PY -->|compact JSON snapshot| MOD
```

### Dual-Source Data Resolution

1. **Live Bridge (Priority 1)** — For OMP sessions started after installation, `herdr-omp-panel-bridge.ts` publishes exact `HC_TERMINAL_ID → sessionFile` mapping, live `runningTools`, and `blocked` state (e.g., `ask` or tool approval).
2. **On-Disk JSONL Fallback (Priority 2)** — Works immediately for already-running OMP sessions by matching the focused terminal's `cwd` and title against `~/.omp/agent/sessions/<encoded-cwd>/*.jsonl`, pairing `tool_execution_start` with `toolResult`, and scanning `<session-dir>/*.jsonl` for subagents.

### Repository Layout

```text
herdr-omp-panel/
├── extension/
│   └── herdr-omp-panel-bridge.ts   # OMP extension for live terminal/tool telemetry
├── mod/
│   ├── mod.json                    # Herdr mod manifest
│   ├── main.js                     # Herdr GPUI-kit panel + tab-bar toggle
│   ├── inspect-omp.py              # Fast Python inspector for OMP JSONL & subagents
│   └── icons/                      # Monochrome SVG icons
├── install.sh                      # One-command installer & layout wirer
├── LICENSE                         # MIT License
└── README.md
```

---

## Troubleshooting

- **Panel says "No OMP session matched this terminal"**: Focus a Herdr pane running `omp`, or click the session pill in the panel header to pick any recent OMP session manually.
- **Layout errors after editing**: Check `herdr-app status` and `~/.config/herdr-app/*.error`. A backup of your previous layout is saved at `<layout>.json.bak-before-omp-panel`.
- **Re-sync after pulling updates**: Re-run `./install.sh`; Herdr hot-reloads the mod automatically.

## Uninstall

1. Remove the installed files:
   ```bash
   rm -rf ~/.config/herdr-app/mods/omp-panel
   rm -f ~/.omp/agent/extensions/herdr-omp-panel-bridge.ts
   rm -rf ~/.omp/run/herdr-panel
   ```
2. Restore your layout from `~/.config/herdr-app/layouts/<your-layout>.json.bak-before-omp-panel` (or remove the `omp-panel-toggle` and `omp-panel` nodes from your layout JSON).

## License

[MIT](./LICENSE) © 2026 [littleq0903](https://github.com/littleq0903)
