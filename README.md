# herdr-omp-panel

**herdr-omp-panel** is an open-source, native right-side inspector mod for **[Herdr](https://herdr.dev) (Herdr.app)** built with **GPUI-kit** that surfaces hidden real-time execution state inside **[OMP (oh-my-pi)](https://github.com/can1357/oh-my-pi)** coding-agent sessions. Instead of digging through terminal scrollback or switching panes to inspect background workers, herdr-omp-panel acts as a live tool monitor, todo/task tracker, clickable subagent session viewer, and assign/reply inspector directly beside your active terminal.

![Herdr with OMP Inspector Panel](docs/screenshots/hero.png)

## Screenshots

| Overview (Live Tools, Tasks & Subagents) | Subagents List | Subagent Session Drill-Down |
| :---: | :---: | :---: |
| <img src="docs/screenshots/overview.png" width="280" alt="herdr-omp-panel Overview tab showing live running tools, task progress bar, and active subagents" /> | <img src="docs/screenshots/subagents.png" width="280" alt="herdr-omp-panel Subagents tab listing running and completed OMP subagents" /> | <img src="docs/screenshots/subagent-session.png" width="280" alt="herdr-omp-panel Subagent Session viewer showing tool calls and conversation inside a subagent" /> |

| Assigns, Steers & Replies | Full Conversation Thread |
| :---: | :---: |
| <img src="docs/screenshots/assigns.png" width="320" alt="herdr-omp-panel Assigns tab with expanded steer message and Open session button" /> | <img src="docs/screenshots/thread.png" width="320" alt="herdr-omp-panel Thread tab showing filterable messages, tool calls, and thinking blocks" /> |

---

## Capability Matrix

| OMP Hidden State | Panel View | Data Source | Interactive Capabilities |
| --- | --- | --- | --- |
| **Live running tools** (main + subagents) | `Overview` → Running Tools | Bridge telemetry (`herdr-omp-panel-bridge.ts`) + unpaired `tool_execution_start` in JSONL | Live elapsed timer, tool name, intent summary, click subagent badge to jump to its session |
| **Task / todo progress** | `Overview` → Task Status | Latest `todo` `toolResult` (`details.phases[]`) in session JSONL | Completion percentage bar (`done/total`), auto-collapsed completed phases, click to expand/collapse |
| **Subagent sessions** (`task`, `scout`, `reviewer`, `vibe`, advisor) | `Subagents` & `Overview` | Parent `task`/`job_result`/`async-result` entries + `<session-dir>/*.jsonl` & `*.md` | Status filters (`All`, `Running`, `Done`, `Failed`); click any subagent to open its full **Session / Assign / Output** drill-down |
| **Assigns, steers & replies** | `Assigns` | `task` spawns, `write agent://`, `vibe_send`, `btw-inject`, `async-result`, `advisor` | Filter by `Assigns`, `Replies`, `Steers`; click to expand full payload, copy, or jump directly to the subagent session |
| **Full conversation thread** | `Thread` | Main & subagent JSONL (`user`, `assistant`, `thinking`, `toolCall`, `toolResult`, `custom_message`) | Filter by `All`, `Messages`, `Tools`, `Thinking`; click any entry to inspect arguments, outputs, and thinking with one-click Copy |
| **Multi-session navigation** | Header session switcher | Focused Herdr pane (`focused()`, `panes()`) + `~/.omp/agent/sessions/` | Auto-follows the focused Herdr terminal; click header pill to pin/inspect any recent OMP session on disk |

---

## Install with an AI Agent (Recommended)

Paste this prompt into **OMP**, **Claude Code**, **Codex**, or any coding agent running on your machine:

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

| Step | Action | Verification |
| --- | --- | --- |
| 1. Prerequisites | Confirm `herdr-app` CLI, `python3`, and `~/.config/herdr-app` exist. Do **not** restart or stop Herdr (`herdr-app` hot-reloads mods and layouts live). | `which herdr-app python3` |
| 2. Extension | Copy `extension/herdr-omp-panel-bridge.ts` → `~/.omp/agent/extensions/herdr-omp-panel-bridge.ts`. | File exists; loaded automatically on next OMP start. |
| 3. Mod | Copy `mod/{mod.json,main.js,inspect-omp.py}` and `mod/icons/*.svg` → `~/.config/herdr-app/mods/omp-panel/`. Ensure `inspect-omp.py` is executable (`chmod +x`). | `herdr-app check ~/.config/herdr-app/mods/omp-panel` exits 0. |
| 4. Layout | Read active layout from `herdr-app status` (`.layout`). Never edit shipped layouts (`main`, `terminals`, `win98`) in place—clone first with `herdr-app do layout.clone '{"name":"<active>","as":"herdr-omp-panel"}'`. Add `omp-panel-toggle` (`role: "toggle"`) to `tabs-row` and `omp-panel` column to `work-body`. | `herdr-app status` shows no new errors; `~/.config/herdr-app/*.error` absent. |
| 5. Visual QA | Capture a frame with `herdr-app shot /tmp/omp-panel.png` and inspect it to confirm the right-side panel and tab-bar `OMP` button render properly. | Clean panel render, then remove `/tmp/omp-panel.png`. |

> **Security & Permissions Note for Agents:** Inform the user before installing that this Herdr mod executes local `python3` (`exec`) to read `~/.omp/agent/sessions/` and `~/.omp/run/herdr-panel/`, invokes `pbcopy` (macOS) for clipboard copy, and installs a local OMP extension writing atomic JSON snapshots to `~/.omp/run/herdr-panel/terminals/`. It makes **zero network calls**.

---

## Manual Installation

### Prerequisites

- **macOS** (Herdr.app + `python3`; `pbcopy` for clipboard copy)
- **[Herdr](https://herdr.dev)** (`herdr-app` CLI in `PATH`)
- **[OMP (oh-my-pi)](https://github.com/can1357/oh-my-pi)**

### Quick Install

```bash
git clone https://github.com/littleq0903/herdr-omp-panel.git
cd herdr-omp-panel
./install.sh
```

`./install.sh` performs four steps:
1. Installs `extension/herdr-omp-panel-bridge.ts` into `~/.omp/agent/extensions/`.
2. Copies `mod/` into `~/.config/herdr-app/mods/omp-panel/` (respecting `HERDR_APP_HOME` if set).
3. Validates the mod with `herdr-app check`.
4. Wires `omp-panel-toggle` (tab bar button) and `omp-panel` (right-side column) into your active personal layout—automatically cloning if you are on a shipped layout (`main`, `terminals`, `win98`) and saving a `.bak-before-omp-panel` backup first.

---

## Architecture

```mermaid
flowchart LR
  OMP["OMP Process (oh-my-pi)"]
  EXT["herdr-omp-panel-bridge.ts\n(~/.omp/agent/extensions/)"]
  LIVE["~/.omp/run/herdr-panel/\nterminals/<HC_TERMINAL_ID>.json"]
  JSONL["~/.omp/agent/sessions/\n<cwd>/<session>.jsonl + <session-dir>/*.jsonl"]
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

1. **Live Telemetry Bridge (Priority 1)** — For OMP sessions started after installation, `herdr-omp-panel-bridge.ts` publishes exact `HC_TERMINAL_ID → sessionFile` mapping, live `runningTools`, and `blocked` state (`ask` / tool approval).
2. **On-Disk JSONL Fallback (Priority 2)** — Works immediately for already-running OMP sessions by matching the focused terminal's `cwd` and title against `~/.omp/agent/sessions/<encoded-cwd>/*.jsonl`, pairing `tool_execution_start` with `toolResult`, and scanning `<session-dir>/*.jsonl` for subagents.

### Keybindable Commands (`keys.json` / `herdr-app do`)

The mod listens to Herdr's `nextCommand()` channel so you can bind shortcuts in `~/.config/herdr-app/keys.json` or drive it from scripts:

- `omp-panel.overview` — Switch to Overview tab
- `omp-panel.subagents` — Switch to Subagents tab
- `omp-panel.assigns` — Switch to Assigns tab
- `omp-panel.thread` — Switch to Thread tab
- `omp-panel.refresh` — Force immediate refresh
- `omp-panel.back` — Return from Subagent Session view to main session

### Repository Layout

```text
herdr-omp-panel/
├── docs/screenshots/               # Real Herdr + OMP panel screenshots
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

## FAQ

**Does herdr-omp-panel work with OMP sessions that are already running?**
Yes. Even before restarting OMP to load `herdr-omp-panel-bridge.ts`, the panel resolves the focused terminal's `cwd` and title against `~/.omp/agent/sessions/` and parses the live append-only JSONL files directly. New OMP sessions gain the `live` badge via the extension bridge for exact terminal-to-session binding.

**How does it handle subagent sessions without switching terminals?**
OMP writes each subagent (`task`, `scout`, `reviewer`, `vibe`, advisor) to its own `<SubagentName>.jsonl` (and optional `.md` artifact) inside the parent session's directory. Clicking any subagent card loads that file on demand into the panel's **Session / Assign / Output** drill-down view while keeping your main terminal untouched.

**Does herdr-omp-panel make any network requests or send telemetry?**
No. All inspection happens locally on disk (`~/.omp/agent/sessions/` and `~/.omp/run/herdr-panel/`). Zero external network calls are made.

**How does it affect Herdr performance when the window is hidden?**
Polling automatically pauses when `window()?.visible` is `false` and resumes on render, and folder watching uses Herdr's native `watchFolder()` scoped to the active session directory.

**How do I toggle or uninstall the panel?**
Click the **OMP** button in Herdr's top-right tab bar (or run `herdr-app do layout.toggle '{"id":"omp-panel"}'`). To uninstall completely:

```bash
rm -rf ~/.config/herdr-app/mods/omp-panel
rm -f ~/.omp/agent/extensions/herdr-omp-panel-bridge.ts
rm -rf ~/.omp/run/herdr-panel
```

Then restore your layout from `~/.config/herdr-app/layouts/<your-layout>.json.bak-before-omp-panel` (or remove the `omp-panel-toggle` and `omp-panel` nodes).

## License

[MIT](./LICENSE) © 2026 [littleq0903](https://github.com/littleq0903)
