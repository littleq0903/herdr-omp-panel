// Herdr OMP Inspector Panel
// Shows live OMP (oh-my-pi) internal state beside the focused terminal:
//   - Running tools (main session + active subagents)
//   - Overall task / todo phase progress
//   - Subagents list, each clickable to open its full Session view
//   - All assigns, responses, steers, and conversation threads (clickable to expand)
//
// Roles (props.role):
//   - "toggle": compact tab-bar button that shows/hides the layout's "omp-panel" node
//   - default:  the right-side inspector panel

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  appHome,
  checking,
  exec,
  focused,
  layout,
  nextCommand,
  panes,
  props as blockProps,
  run,
  settings,
  theme,
  watchFolder,
  window as appWindow,
} from "herdr";

const PANEL_ID = "omp-panel";
const ACTIVE_POLL_MS = 1400;
const IDLE_POLL_MS = 4000;

const stop = (_e, cx) => cx.stop_propagation();

function S() {
  const b = Number(settings().ui_font_size) || 13;
  return {
    title: b + 0.5,
    body: b,
    secondary: b - 0.5,
    label: b - 1.5,
    mono: Math.max(10.5, b - 1.5),
  };
}

const monoFont = () => settings().font_family || "Menlo";

function icon(name, size, color) {
  return svg(`mods/omp-panel/icons/${name}.svg`).size(size).flex_none().text_color(color);
}

function dot(color, size = 7) {
  return div().w(size).h(size).flex_none().rounded_full().bg(color);
}

function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  if (Array.isArray(node.children)) {
    for (const c of node.children) {
      const hit = findNode(c, id);
      if (hit) return hit;
    }
  }
  return null;
}

function statusColor(status, t) {
  switch (status) {
    case "running":
    case "working":
    case "in_progress":
      return t.working || t.accent;
    case "blocked":
    case "pending":
      return t.blocked || t.ansi3;
    case "failed":
    case "error":
      return t.ansi1;
    case "completed":
    case "done":
      return t.done || t.ansi2;
    default:
      return t.muted;
  }
}

function shortModel(model) {
  if (!model) return "";
  const parts = String(model).split("/");
  return parts[parts.length - 1];
}

function formatDuration(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m${s}s`;
}

function formatAgo(ms) {
  if (!ms || !Number.isFinite(ms)) return "";
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 5000) return "just now";
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

function formatTime(ms) {
  if (!ms || !Number.isFinite(ms)) return "";
  try {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return "";
  }
}

function formatTokens(n) {
  if (!n || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function pill(text, color, bg) {
  return h_flex()
    .h(18)
    .px(6)
    .flex_none()
    .items_center()
    .rounded(9)
    .bg(bg)
    .text_size(S().label)
    .text_color(color)
    .child(text);
}

function filterBar(t, id, options, value, onPick) {
  return h_flex()
    .id(id)
    .flex_none()
    .gap(4)
    .items_center()
    .flex_wrap()
    .children(
      options.map(([k, label]) => {
        const on = k === value;
        return h_flex()
          .id(`${id}-${k}`)
          .h(22)
          .px(8)
          .flex_none()
          .items_center()
          .rounded(6)
          .bg(on ? t.selected : t.chrome)
          .border_1()
          .border_color(on ? t.accent : t.border)
          .text_size(S().label)
          .text_color(on ? t.foreground : t.muted)
          .when(on, (el) => el.font_semibold())
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => onPick(k, cx))
          .child(label);
      })
    );
}

function tabBar(t, id, tabs, value, onPick) {
  return h_flex()
    .id(id)
    .flex_none()
    .px(10)
    .py(6)
    .gap(4)
    .border_b_1()
    .border_color(t.border)
    .bg(t.chrome)
    .children(
      tabs.map(([k, label, badge]) => {
        const on = k === value;
        return h_flex()
          .id(`${id}-${k}`)
          .h(26)
          .px(8)
          .gap(5)
          .flex_none()
          .items_center()
          .rounded(6)
          .bg(on ? t.raised : t.chrome)
          .when(on, (el) => el.border_1().border_color(t.border))
          .text_size(S().secondary)
          .text_color(on ? t.foreground : t.muted)
          .when(on, (el) => el.font_semibold())
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => onPick(k, cx))
          .child(label)
          .when(badge !== null && badge !== undefined && badge !== "", (el) =>
            el.child(
              h_flex()
                .h(16)
                .px(5)
                .items_center()
                .rounded(8)
                .bg(on ? t.selected : t.surface)
                .text_size(S().label - 0.5)
                .text_color(on ? t.foreground : t.muted)
                .child(String(badge))
            )
          );
      })
    );
}

function monoBlock(t, id, text, maxH = 260) {
  return div()
    .id(id)
    .w_full()
    .max_h(maxH)
    .overflow_y_scrollbar()
    .p(8)
    .rounded(6)
    .bg(t.background)
    .border_1()
    .border_color(t.border)
    .font_family(monoFont())
    .text_size(S().mono)
    .text_color(t.foreground)
    .child(text || "(empty)");
}

function sectionHeader(t, title, rightNode = null) {
  return h_flex()
    .flex_none()
    .items_center()
    .justify_between()
    .gap(8)
    .child(
      div()
        .text_size(S().label)
        .font_semibold()
        .text_color(t.muted)
        .child(title)
    )
    .when(Boolean(rightNode), (el) => el.child(rightNode));
}

function getFocusedContext() {
  const f = focused();
  const allPanes = panes();
  const pane = f?.pane
    ? allPanes.find((p) => p.pane === f.pane)
    : f?.terminal
      ? allPanes.find((p) => p.terminal === f.terminal)
      : allPanes.find((p) => p.focused) ?? null;

  const terminal = f?.terminal ?? pane?.terminal ?? "";
  const cwd = f?.cwd ?? pane?.cwd ?? "";
  const title = pane?.title ?? "";
  const status = pane?.status ?? "";
  const app = pane?.app ?? pane?.program?.key ?? "";
  return { terminal, cwd, title, status, app };
}

function renderToggle() {
  const t = theme();
  const root = layout();
  const node = findNode(root, PANEL_ID);
  const open = Boolean(node && !node.hidden);
  const fctx = getFocusedContext();
  const isWorking = fctx.status === "working";
  const isBlocked = fctx.status === "blocked";

  return h_flex()
    .size_full()
    .items_center()
    .justify_center()
    .px(4)
    .bg(t.chrome)
    .child(
      h_flex()
        .id("toggle-omp-panel")
        .h(26)
        .px(8)
        .gap(5)
        .items_center()
        .rounded(6)
        .bg(open ? t.selected : t.chrome)
        .border_1()
        .border_color(open ? t.accent : t.border)
        .text_size(S().secondary)
        .text_color(open ? t.foreground : t.muted)
        .when(open, (el) => el.font_semibold())
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", stop)
        .on_click(() => run("layout.toggle", { id: PANEL_ID }))
        .child(
          isWorking
            ? icon("ring", 12, t.working || t.accent).spin(900)
            : isBlocked
              ? dot(t.blocked || t.ansi3, 7)
              : icon("panel", 13, open ? t.foreground : t.muted)
        )
        .child("OMP")
    );
}

export default class OmpPanel extends View {
  init(_props, cx) {
    this.role = blockProps()?.role ?? "panel";
    if (this.role === "toggle") return;

    this.tab = "overview"; // overview | subagents | assigns | thread
    this.subagentFilter = "all"; // all | running | completed | failed
    this.assignFilter = "all"; // all | assign | response | steer
    this.threadFilter = "all"; // all | messages | tools | thinking

    this.manualSession = null; // explicit sessionFile path, or null for auto-follow
    this.showSessionPicker = false;

    this.data = null;
    this.loading = false;
    this.error = null;
    this.lastKey = "";
    this.copiedId = null;

    this.expanded = new Set(); // expanded item IDs

    // Subagent drill-down state
    this.selectedSubagent = null; // { id, name, jsonlPath, status }
    this.subagentTab = "thread"; // thread | assign | output
    this.subagentData = null;
    this.subagentLoading = false;
    this.subagentError = null;

    this.inFlight = false;
    this.subInFlight = false;
    this.closed = false;
    this.watchGen = 0;
    this.pollTimer = null;
    this.watchHandle = null;
    this.watchedDir = null;

    if (checking()) return;

    this.listenCommands(cx);
    this.refresh(cx);
    this.schedulePoll(cx);
  }

  listenCommands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (!cmd) continue;
        if (cmd === "overview" || cmd === "subagents" || cmd === "assigns" || cmd === "thread") {
          this.selectedSubagent = null;
          this.showSessionPicker = false;
          this.expanded.clear();
          this.tab = cmd;
          cx.notify();
        } else if (cmd === "refresh") {
          this.refresh(cx);
        } else if (cmd === "open_subagent") {
          const first = (this.data?.subagents || []).find((s) => s.hasSessionFile) || this.data?.subagents?.[0];
          if (first) this.openSubagent(cx, first);
        } else if (cmd === "expand_assign") {
          this.selectedSubagent = null;
          this.expanded.clear();
          this.tab = "assigns";
          this.assignFilter = "assign";
          const assigns = [...(this.data?.assigns || [])].reverse().filter((a) => a.kind === "assign");
          if (assigns[0]) this.expanded.add(assigns[0].id);
          cx.notify();
        } else if (cmd === "back") {
          this.selectedSubagent = null;
          cx.notify();
        }
      }
    });
  }

  scriptPath() {
    return `${appHome()}/mods/omp-panel/inspect-omp.py`;
  }

  schedulePoll(cx) {
    if (this.pollTimer || this.closed) return;
    const isWorking =
      this.data?.terminalStatus === "working" ||
      (this.data?.runningTools?.length ?? 0) > 0 ||
      Boolean(this.selectedSubagent && this.selectedSubagent.status === "running");
    const delay = isWorking ? ACTIVE_POLL_MS : IDLE_POLL_MS;
    this.pollTimer = cx.timer.after(delay, (cx) => {
      this.pollTimer = null;
      if (this.closed) return;
      const win = appWindow();
      if (win && !win.visible) return;
      this.refresh(cx);
      if (this.selectedSubagent?.jsonlPath) {
        this.loadSubagentSession(cx, this.selectedSubagent, true);
      }
      this.schedulePoll(cx);
    });
  }

  ensureWatch(cx, dir) {
    if (!dir || dir === this.watchedDir || checking() || this.closed) return;
    if (this.watchHandle) {
      try {
        this.watchHandle.cancel();
      } catch {}
      this.watchHandle = null;
    }
    this.watchedDir = dir;
    const gen = ++this.watchGen;
    cx.spawn(async (cx) => {
      while (!this.closed && this.watchGen === gen && this.watchedDir === dir) {
        const win = appWindow();
        if (win && !win.visible) {
          await cx.sleep(1500);
          continue;
        }
        try {
          const w = watchFolder(dir);
          this.watchHandle = w;
          const changed = await w;
          if (this.watchHandle === w) this.watchHandle = null;
          if (this.closed || this.watchGen !== gen || this.watchedDir !== dir) break;
          if (Array.isArray(changed) && changed.length > 0) {
            this.refresh(cx);
            if (this.selectedSubagent?.jsonlPath) {
              this.loadSubagentSession(cx, this.selectedSubagent, true);
            }
          }
          await cx.sleep(250);
        } catch {
          if (this.closed || this.watchGen !== gen) break;
          await cx.sleep(3000);
        }
      }
    });
  }

  async close() {
    this.closed = true;
    this.watchGen += 1;
    if (this.pollTimer) {
      try {
        this.pollTimer.cancel?.();
      } catch {}
      this.pollTimer = null;
    }
    if (this.watchHandle) {
      try {
        this.watchHandle.cancel();
      } catch {}
      this.watchHandle = null;
    }
    this.watchedDir = null;
  }

  refresh(cx) {
    if (checking() || this.inFlight || this.closed) return;
    const fctx = getFocusedContext();
    this.inFlight = true;
    if (!this.data) this.loading = true;
    const args = [
      this.scriptPath(),
      "snapshot",
      "--terminal",
      fctx.terminal || "",
      "--cwd",
      fctx.cwd || "",
      "--title",
      fctx.title || "",
      "--status",
      fctx.status || "",
    ];
    if (this.manualSession) {
      args.push("--session", this.manualSession);
    }

    cx.spawn(async (cx) => {
      try {
        const res = await exec("python3", args, { timeout: 10000 });
        if (res.code !== 0) {
          this.error = res.stderr?.trim() || `inspector exited ${res.code}`;
        } else {
          const parsed = JSON.parse(res.stdout);
          this.data = parsed;
          this.error = parsed.error || null;
          if (parsed?.meta?.sessionFile) {
            const parentDir = parsed.meta.sessionFile.replace(/\/[^/]+$/, "");
            this.ensureWatch(cx, parentDir);
          }
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.inFlight = false;
        this.loading = false;
        cx.notify();
      }
    });
  }

  openSubagent(cx, sa) {
    this.selectedSubagent = {
      id: sa.id,
      name: sa.name || sa.id,
      jsonlPath: sa.jsonlPath,
      status: sa.status,
      task: sa.task,
      context: sa.context,
      agent: sa.agent,
      model: sa.model,
    };
    this.subagentTab = "thread";
    this.subagentData = null;
    this.subagentError = null;
    this.expanded.clear();
    cx.notify();
    if (sa.jsonlPath) {
      this.loadSubagentSession(cx, this.selectedSubagent, false);
    }
  }

  loadSubagentSession(cx, sa, silent = false) {
    if (checking() || this.subInFlight || !sa?.jsonlPath) return;
    this.subInFlight = true;
    if (!silent) this.subagentLoading = true;
    const args = [this.scriptPath(), "session", "--file", sa.jsonlPath];
    if (sa.status === "running") args.push("--active");

    cx.spawn(async (cx) => {
      try {
        const res = await exec("python3", args, { timeout: 10000 });
        if (res.code !== 0) {
          this.subagentError = res.stderr?.trim() || `session load exited ${res.code}`;
        } else {
          const parsed = JSON.parse(res.stdout);
          if (this.selectedSubagent?.jsonlPath === sa.jsonlPath) {
            this.subagentData = parsed;
            this.subagentError = parsed.error || null;
          }
        }
      } catch (e) {
        this.subagentError = String(e?.message ?? e);
      } finally {
        this.subInFlight = false;
        this.subagentLoading = false;
        cx.notify();
      }
    });
  }

  copyText(cx, id, text) {
    if (checking() || !text) return;
    this.copiedId = id;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await exec("python3", ["-c", "import subprocess, sys; subprocess.run(['pbcopy'], input=sys.argv[1].encode())", text], {
          timeout: 3000,
        });
      } catch {}
      await cx.sleep(1200);
      if (this.copiedId === id) {
        this.copiedId = null;
        cx.notify();
      }
    });
  }

  toggleExpand(id, cx) {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    cx.notify();
  }

  // ---- Render Helpers ----

  renderCopyBtn(t, id, text) {
    const copied = this.copiedId === id;
    return h_flex()
      .id(`copy-${id}`)
      .h(22)
      .px(7)
      .gap(4)
      .flex_none()
      .items_center()
      .rounded(5)
      .border_1()
      .border_color(t.border)
      .bg(t.surface)
      .text_size(S().label)
      .text_color(copied ? t.done || t.ansi2 : t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => this.copyText(cx, id, text))
      .child(icon(copied ? "check" : "copy", 11, copied ? t.done || t.ansi2 : t.muted))
      .child(copied ? "Copied" : "Copy");
  }

  renderRunningTools(t, tools, compact = false) {
    const list = Array.isArray(tools) ? tools : [];
    if (!list.length) {
      if (compact) return null;
      return v_flex()
        .flex_none()
        .gap(6)
        .p(10)
        .rounded(8)
        .bg(t.surface)
        .border_1()
        .border_color(t.border)
        .child(sectionHeader(t, "RUNNING TOOLS", pill("Idle", t.muted, t.chrome)))
        .child(
          div()
            .text_size(S().secondary)
            .text_color(t.muted)
            .child("No tools currently executing.")
        );
    }

    return v_flex()
      .flex_none()
      .gap(6)
      .p(10)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.working || t.accent)
      .child(
        sectionHeader(
          t,
          "RUNNING TOOLS",
          pill(`${list.length} active`, t.working || t.accent, t.selected)
        )
      )
      .children(
        list.map((rt, idx) => {
          const elapsed = rt.startedAt ? formatDuration(Date.now() - rt.startedAt) : "";
          const sub = rt.subagentId;
          return h_flex()
            .id(`rt-${rt.toolCallId || idx}`)
            .p(7)
            .gap(8)
            .items_start()
            .rounded(6)
            .bg(t.background)
            .border_1()
            .border_color(t.border)
            .child(
              div()
                .pt(2)
                .flex_none()
                .child(icon("ring", 13, t.working || t.accent).spin(900))
            )
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(3)
                .child(
                  h_flex()
                    .gap(6)
                    .items_center()
                    .flex_wrap()
                    .child(
                      div()
                        .font_family(monoFont())
                        .text_size(S().secondary)
                        .font_semibold()
                        .text_color(t.foreground)
                        .child(rt.toolName || "tool")
                    )
                    .when(Boolean(sub), (el) =>
                      el.child(
                        h_flex()
                          .id(`rt-sub-${idx}`)
                          .h(18)
                          .px(6)
                          .items_center()
                          .rounded(9)
                          .bg(t.selected)
                          .text_size(S().label)
                          .text_color(t.accent)
                          .cursor_pointer()
                          .on_mouse_down("left", stop)
                          .on_click((_e, cx) => {
                            const found = (this.data?.subagents || []).find((s) => s.id === sub);
                            if (found) this.openSubagent(cx, found);
                          })
                          .child(sub)
                      )
                    )
                    .when(Boolean(elapsed), (el) =>
                      el.child(
                        div()
                          .text_size(S().label)
                          .text_color(t.muted)
                          .child(elapsed)
                      )
                    )
                )
                .when(Boolean(rt.summary), (el) =>
                  el.child(
                    div()
                      .text_size(S().secondary)
                      .text_color(t.muted)
                      .child(rt.summary)
                  )
                )
            );
        })
      );
  }

  renderTodos(t, todos) {
    if (!todos || !Array.isArray(todos.phases) || !todos.phases.length) {
      return v_flex()
        .flex_none()
        .gap(6)
        .p(10)
        .rounded(8)
        .bg(t.surface)
        .border_1()
        .border_color(t.border)
        .child(sectionHeader(t, "TASK STATUS"))
        .child(
          div()
            .text_size(S().secondary)
            .text_color(t.muted)
            .child("No todo checklist in this session yet.")
        );
    }

    const total = todos.total || 0;
    const done = todos.done || 0;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    return v_flex()
      .flex_none()
      .gap(8)
      .p(10)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        sectionHeader(
          t,
          "TASK STATUS",
          pill(`${done}/${total} · ${pct}%`, done === total && total > 0 ? t.done || t.ansi2 : t.foreground, t.chrome)
        )
      )
      .child(
        // Progress bar (20 flex segments — GPUI-safe without CSS % strings)
        h_flex()
          .h(5)
          .w_full()
          .gap(1)
          .rounded(3)
          .overflow_hidden()
          .children(
            Array.from({ length: 20 }, (_, i) => {
              const filled = i < Math.round((pct / 100) * 20);
              return div()
                .flex_1()
                .h_full()
                .bg(filled ? (pct === 100 ? t.done || t.ansi2 : t.accent) : t.background);
            })
          )
      )
      .children(
        todos.phases.map((ph, pi) => {
          const tasks = ph.tasks || [];
          const phDone = tasks.filter((x) => x.status === "completed").length;
          const allDone = tasks.length > 0 && phDone === tasks.length;
          const phaseKey = `todo-phase-${pi}`;
          const expanded = allDone ? this.expanded.has(phaseKey) : !this.expanded.has(phaseKey);

          return v_flex()
            .id(`phase-${pi}`)
            .gap(4)
            .child(
              h_flex()
                .id(`phase-hdr-${pi}`)
                .gap(5)
                .py(2)
                .items_center()
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .rounded(4)
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => this.toggleExpand(phaseKey, cx))
                .child(icon(expanded ? "chevron-down" : "chevron-right", 11, t.muted))
                .when(allDone, (el) => el.child(icon("check", 11, t.done || t.ansi2)))
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(S().label)
                    .font_semibold()
                    .text_color(allDone ? t.muted : t.foreground)
                    .child(ph.name)
                )
                .child(
                  div()
                    .flex_none()
                    .text_size(S().label)
                    .text_color(t.dim || t.muted)
                    .child(`${phDone}/${tasks.length}`)
                )
            )
            .when(expanded, (el) =>
              el.children(
                tasks.map((tk, ti) => {
                  const st = tk.status;
                  const mark =
                    st === "completed"
                      ? icon("check", 12, t.done || t.ansi2)
                      : st === "in_progress"
                        ? icon("ring", 12, t.working || t.accent).spin(900)
                        : st === "abandoned"
                          ? icon("close", 11, t.dim || t.muted)
                          : dot(t.border, 7);
                  return h_flex()
                    .id(`task-${pi}-${ti}`)
                    .pl(12)
                    .gap(7)
                    .py(2)
                    .items_start()
                    .child(h_flex().w(14).h(16).flex_none().items_center().justify_center().child(mark))
                    .child(
                      div()
                        .flex_1()
                        .min_w(0)
                        .text_size(S().secondary)
                        .text_color(
                          st === "in_progress"
                            ? t.foreground
                            : st === "completed"
                              ? t.muted
                              : st === "abandoned"
                                ? t.dim || t.muted
                                : t.foreground
                        )
                        .when(st === "in_progress", (row) => row.font_semibold())
                        .child(tk.content)
                    );
                })
              )
            );
        })
      );
  }

  renderSubagentCard(t, sa, prefix = "sa") {
    const col = statusColor(sa.status, t);
    const isRunning = sa.status === "running";
    const activeTool = sa.runningTools?.[0];
    const dur = sa.durationMs != null ? formatDuration(sa.durationMs) : "";

    return v_flex()
      .id(`${prefix}-${sa.id}`)
      .p(9)
      .gap(5)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(isRunning ? t.working || t.accent : t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => this.openSubagent(cx, sa))
      .child(
        h_flex()
          .gap(7)
          .items_center()
          .child(
            isRunning
              ? icon("ring", 12, col).spin(900)
              : dot(col, 8)
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(S().body)
              .font_semibold()
              .text_color(t.foreground)
              .child(sa.name || sa.id)
          )
          .child(pill(sa.agent || "task", t.muted, t.chrome))
          .child(icon("chevron-right", 13, t.muted))
      )
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .flex_wrap()
          .text_size(S().label)
          .text_color(t.muted)
          .child(div().text_color(col).child(sa.status || "unknown"))
          .when(Boolean(sa.model), (el) => el.child(shortModel(sa.model)))
          .when(sa.toolCount > 0, (el) => el.child(`${sa.toolCount} tools`))
          .when(Boolean(dur), (el) => el.child(dur))
          .when(!sa.hasSessionFile, (el) => el.child("(no session file)"))
      )
      .when(Boolean(activeTool), (el) =>
        el.child(
          h_flex()
            .px(7)
            .py(4)
            .gap(6)
            .items_center()
            .rounded(5)
            .bg(t.background)
            .child(icon("ring", 11, t.working || t.accent).spin(900))
            .child(
              div()
                .font_family(monoFont())
                .text_size(S().label)
                .text_color(t.foreground)
                .child(activeTool.toolName)
            )
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(S().label)
                .text_color(t.muted)
                .child(activeTool.summary || "")
            )
        )
      )
      .when(Boolean(!activeTool && (sa.task || sa.lastOutput)), (el) =>
        el.child(
          div()
            .truncate()
            .text_size(S().secondary)
            .text_color(t.muted)
            .child(String(sa.task || sa.lastOutput).replace(/\s+/g, " ").slice(0, 140))
        )
      );
  }

  renderAssignCard(t, item) {
    const exp = this.expanded.has(item.id);
    const kindColor =
      item.kind === "assign"
        ? t.accent
        : item.kind === "response"
          ? t.done || t.ansi2
          : item.kind === "advisor"
            ? t.blocked || t.ansi3
            : t.ansi4 || t.foreground;
    const subTarget =
      item.kind === "assign" || item.kind === "steer"
        ? (this.data?.subagents || []).find((s) => s.id === item.to && s.hasSessionFile)
        : (this.data?.subagents || []).find((s) => s.id === item.from && s.hasSessionFile);

    return v_flex()
      .id(`asg-${item.id}`)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(exp ? t.accent : t.border)
      .child(
        h_flex()
          .id(`asg-hdr-${item.id}`)
          .p(9)
          .gap(7)
          .items_start()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => this.toggleExpand(item.id, cx))
          .child(
            div()
              .pt(2)
              .flex_none()
              .child(icon(exp ? "chevron-down" : "chevron-right", 13, t.muted))
          )
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(3)
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .flex_wrap()
                  .child(pill(item.kind, kindColor, t.chrome))
                  .child(
                    div()
                      .flex_1()
                      .min_w(0)
                      .truncate()
                      .text_size(S().secondary)
                      .font_semibold()
                      .text_color(t.foreground)
                      .child(item.title || `${item.from} → ${item.to}`)
                  )
                  .when(Boolean(item.timestamp), (el) =>
                    el.child(
                      div()
                        .text_size(S().label)
                        .text_color(t.dim || t.muted)
                        .child(formatTime(item.timestamp))
                    )
                  )
              )
              .when(!exp && Boolean(item.summary), (el) =>
                el.child(
                  div()
                    .truncate()
                    .text_size(S().secondary)
                    .text_color(t.muted)
                    .child(item.summary)
                )
              )
          )
      )
      .when(exp, (el) =>
        el.child(
          v_flex()
            .px(9)
            .pb(9)
            .gap(6)
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .justify_end()
                .when(Boolean(subTarget), (row) =>
                  row.child(
                    h_flex()
                      .id(`asg-open-${item.id}`)
                      .h(22)
                      .px(8)
                      .gap(4)
                      .items_center()
                      .rounded(5)
                      .border_1()
                      .border_color(t.border)
                      .bg(t.chrome)
                      .text_size(S().label)
                      .text_color(t.accent)
                      .cursor_pointer()
                      .hover((s) => s.bg(t.hover))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => this.openSubagent(cx, subTarget))
                      .child(`Open ${subTarget.id} session →`)
                  )
                )
                .child(this.renderCopyBtn(t, item.id, item.fullText || item.summary || ""))
            )
            .child(monoBlock(t, `asg-body-${item.id}`, item.fullText || item.summary, 320))
        )
      );
  }

  renderThreadItem(t, item) {
    const exp = this.expanded.has(item.id);
    const isTool = item.kind === "tool";
    const badgeColor =
      item.kind === "user"
        ? t.accent
        : item.kind === "assistant"
          ? t.done || t.ansi2
          : item.kind === "thinking"
            ? t.muted
            : item.kind === "tool"
              ? statusColor(item.status, t)
              : t.blocked || t.ansi3;

    return v_flex()
      .id(`th-${item.id}`)
      .rounded(7)
      .bg(t.surface)
      .border_1()
      .border_color(exp ? t.accent : t.border)
      .child(
        h_flex()
          .id(`th-hdr-${item.id}`)
          .px(8)
          .py(7)
          .gap(7)
          .items_start()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => this.toggleExpand(item.id, cx))
          .child(
            div()
              .pt(2)
              .flex_none()
              .child(
                isTool && item.status === "running"
                  ? icon("ring", 12, t.working || t.accent).spin(900)
                  : icon(exp ? "chevron-down" : "chevron-right", 12, t.muted)
              )
          )
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(2)
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(pill(item.badge || item.kind, badgeColor, t.chrome))
                  .when(isTool && item.status === "error", (el) =>
                    el.child(pill("error", t.ansi1, t.background))
                  )
                  .child(
                    div()
                      .flex_1()
                      .min_w(0)
                      .truncate()
                      .text_size(S().secondary)
                      .text_color(item.kind === "thinking" ? t.muted : t.foreground)
                      .child(item.summary || item.title || "")
                  )
                  .when(Boolean(item.timestamp), (el) =>
                    el.child(
                      div()
                        .flex_none()
                        .text_size(S().label)
                        .text_color(t.dim || t.muted)
                        .child(formatTime(item.timestamp))
                    )
                  )
              )
          )
      )
      .when(exp, (el) =>
        el.child(
          v_flex()
            .px(8)
            .pb(8)
            .gap(6)
            .child(
              h_flex()
                .justify_end()
                .child(
                  this.renderCopyBtn(
                    t,
                    item.id,
                    isTool
                      ? `ARGS:\n${item.argsText || ""}\n\nRESULT:\n${item.resultText || ""}`
                      : item.fullText || ""
                  )
                )
            )
            .when(isTool, (box) =>
              box
                .child(div().text_size(S().label).font_semibold().text_color(t.muted).child("Arguments"))
                .child(monoBlock(t, `th-args-${item.id}`, item.argsText || "{}", 180))
                .when(Boolean(item.resultText), (b2) =>
                  b2
                    .child(div().text_size(S().label).font_semibold().text_color(t.muted).child("Result"))
                    .child(monoBlock(t, `th-res-${item.id}`, item.resultText, 240))
                )
            )
            .when(!isTool, (box) =>
              box.child(monoBlock(t, `th-body-${item.id}`, item.fullText || item.summary || "", 320))
            )
        )
      );
  }

  renderRecentTools(t, tools) {
    const completed = (tools || []).filter((x) => x.status !== "running").slice(0, 8);
    if (!completed.length) return null;
    return v_flex()
      .flex_none()
      .gap(6)
      .p(10)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(sectionHeader(t, "RECENT TOOLS", pill(String(completed.length), t.muted, t.chrome)))
      .children(
        completed.map((tl) => {
          const eid = `rtool-${tl.toolCallId}`;
          const exp = this.expanded.has(eid);
          const col = statusColor(tl.status, t);
          return v_flex()
            .id(eid)
            .rounded(6)
            .bg(t.background)
            .border_1()
            .border_color(exp ? t.accent : t.border)
            .child(
              h_flex()
                .id(`${eid}-h`)
                .px(7)
                .py(5)
                .gap(6)
                .items_center()
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => this.toggleExpand(eid, cx))
                .child(dot(col, 6))
                .child(
                  div()
                    .font_family(monoFont())
                    .text_size(S().label)
                    .font_semibold()
                    .text_color(t.foreground)
                    .child(tl.toolName)
                )
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(S().label)
                    .text_color(t.muted)
                    .child(tl.summary || "")
                )
                .when(tl.durationMs != null, (el) =>
                  el.child(
                    div()
                      .flex_none()
                      .text_size(S().label)
                      .text_color(t.dim || t.muted)
                      .child(formatDuration(tl.durationMs))
                  )
                )
            )
            .when(exp, (el) =>
              el.child(
                v_flex()
                  .px(7)
                  .pb(7)
                  .gap(5)
                  .child(monoBlock(t, `${eid}-a`, tl.argsText || "{}", 140))
                  .when(Boolean(tl.resultText), (b2) =>
                    b2.child(monoBlock(t, `${eid}-r`, tl.resultText, 180))
                  )
              )
            );
        })
      );
  }

  renderSessionPicker(t) {
    const recent = this.data?.recentSessions || [];
    return v_flex()
      .flex_none()
      .p(10)
      .gap(6)
      .border_b_1()
      .border_color(t.border)
      .bg(t.chrome)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(S().label).font_semibold().text_color(t.muted).child("SELECT OMP SESSION"))
          .child(
            h_flex()
              .id("pick-auto")
              .h(22)
              .px(8)
              .items_center()
              .rounded(5)
              .bg(!this.manualSession ? t.selected : t.surface)
              .border_1()
              .border_color(!this.manualSession ? t.accent : t.border)
              .text_size(S().label)
              .text_color(!this.manualSession ? t.foreground : t.muted)
              .cursor_pointer()
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => {
                this.manualSession = null;
                this.showSessionPicker = false;
                this.selectedSubagent = null;
                this.refresh(cx);
                cx.notify();
              })
              .child("Auto-follow terminal")
          )
      )
      .child(
        div()
          .id("session-picker-list")
          .max_h(220)
          .overflow_y_scrollbar()
          .child(
            v_flex()
              .gap(4)
              .children(
                recent.map((s, idx) => {
                  const active = this.data?.meta?.sessionFile === s.path;
                  return h_flex()
                    .id(`pick-sess-${idx}`)
                    .px(8)
                    .py(6)
                    .gap(8)
                    .items_center()
                    .rounded(6)
                    .bg(active ? t.selected : t.surface)
                    .border_1()
                    .border_color(active ? t.accent : t.border)
                    .cursor_pointer()
                    .hover((st) => st.bg(t.hover))
                    .on_mouse_down("left", stop)
                    .on_click((_e, cx) => {
                      this.manualSession = s.path;
                      this.showSessionPicker = false;
                      this.selectedSubagent = null;
                      this.expanded.clear();
                      this.refresh(cx);
                      cx.notify();
                    })
                    .child(
                      v_flex()
                        .flex_1()
                        .min_w(0)
                        .gap(2)
                        .child(
                          div()
                            .truncate()
                            .text_size(S().secondary)
                            .font_semibold()
                            .text_color(t.foreground)
                            .child(s.title || s.id)
                        )
                        .child(
                          div()
                            .truncate()
                            .text_size(S().label)
                            .text_color(t.muted)
                            .child(`${s.sameCwd ? "● " : ""}${s.cwd || ""}`)
                        )
                    )
                    .child(
                      div()
                        .flex_none()
                        .text_size(S().label)
                        .text_color(t.dim || t.muted)
                        .child(formatAgo(s.mtime))
                    );
                })
              )
          )
      );
  }

  renderSubagentDetail(t) {
    const sa = this.selectedSubagent;
    const sd = this.subagentData;
    const meta = sd?.meta || {};
    const status = sa.status || "unknown";
    const col = statusColor(status, t);

    const assignTask = sd?.assignInit?.task || sa.task || "";
    const assignCtx = sd?.assignInit?.context || sa.context || "";
    const thread = sd?.thread || [];
    const mdOut = sd?.mdOutput || "";

    return v_flex()
      .size_full()
      .bg(t.background)
      .child(
        // Subagent Detail Header
        h_flex()
          .flex_none()
          .h(38)
          .px(10)
          .gap(8)
          .items_center()
          .border_b_1()
          .border_color(t.border)
          .bg(t.chrome)
          .child(
            h_flex()
              .id("sub-back")
              .h(24)
              .px(7)
              .gap(4)
              .flex_none()
              .items_center()
              .rounded(6)
              .border_1()
              .border_color(t.border)
              .bg(t.surface)
              .text_size(S().secondary)
              .text_color(t.foreground)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => {
                this.selectedSubagent = null;
                this.subagentData = null;
                this.expanded.clear();
                cx.notify();
              })
              .child(icon("back", 12, t.foreground))
              .child("Back")
          )
          .child(
            status === "running"
              ? icon("ring", 12, col).spin(900)
              : dot(col, 8)
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(S().title)
              .font_semibold()
              .text_color(t.foreground)
              .child(sa.name || sa.id)
          )
          .child(
            h_flex()
              .id("sub-refresh")
              .size(24)
              .flex_none()
              .items_center()
              .justify_center()
              .rounded(5)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.loadSubagentSession(cx, sa, false))
              .child(icon("refresh", 13, t.muted))
          )
      )
      .child(
        // Meta bar
        h_flex()
          .flex_none()
          .px(10)
          .py(6)
          .gap(8)
          .flex_wrap()
          .items_center()
          .border_b_1()
          .border_color(t.border)
          .bg(t.surface)
          .child(pill(status, col, t.chrome))
          .when(Boolean(meta.agent || sa.agent), (el) =>
            el.child(pill(meta.agent || sa.agent, t.muted, t.chrome))
          )
          .when(Boolean(meta.model || sa.model), (el) =>
            el.child(
              div()
                .font_family(monoFont())
                .text_size(S().label)
                .text_color(t.muted)
                .child(shortModel(meta.model || sa.model))
            )
          )
          .when(Boolean(meta.thinkingLevel), (el) =>
            el.child(pill(`think:${meta.thinkingLevel}`, t.muted, t.chrome))
          )
          .when(Boolean(meta.readOnly), (el) =>
            el.child(pill("read-only", t.muted, t.chrome))
          )
      )
      .child(
        tabBar(
          t,
          "sub-tabs",
          [
            ["thread", "Session", thread.length],
            ["assign", "Assign", null],
            ["output", "Output", mdOut ? "md" : null],
          ],
          this.subagentTab,
          (k, cx) => {
            this.subagentTab = k;
            cx.notify();
          }
        )
      )
      .child(
        div()
          .id("sub-body")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(10)
          .child(
            this.subagentLoading && !sd
              ? h_flex()
                  .gap(8)
                  .items_center()
                  .p(12)
                  .text_size(S().secondary)
                  .text_color(t.muted)
                  .child(icon("ring", 14, t.muted).spin(900))
                  .child("Loading subagent session…")
              : this.subagentError
                ? div().p(10).text_size(S().secondary).text_color(t.ansi1).child(this.subagentError)
                : this.subagentTab === "assign"
                  ? v_flex()
                      .gap(10)
                      .when(Boolean(assignTask), (el) =>
                        el
                          .child(
                            sectionHeader(
                              t,
                              "ASSIGNED TASK",
                              this.renderCopyBtn(t, "sub-task", assignTask)
                            )
                          )
                          .child(monoBlock(t, "sub-task-box", assignTask, 420))
                      )
                      .when(Boolean(assignCtx), (el) =>
                        el
                          .child(
                            sectionHeader(
                              t,
                              "SHARED CONTEXT",
                              this.renderCopyBtn(t, "sub-ctx", assignCtx)
                            )
                          )
                          .child(monoBlock(t, "sub-ctx-box", assignCtx, 360))
                      )
                      .when(!assignTask && !assignCtx, (el) =>
                        el.child(
                          div()
                            .text_size(S().secondary)
                            .text_color(t.muted)
                            .child("No assign payload recorded for this subagent.")
                        )
                      )
                  : this.subagentTab === "output"
                    ? v_flex()
                        .gap(10)
                        .child(
                          sectionHeader(
                            t,
                            mdOut ? "OUTPUT ARTIFACT (.md)" : "LATEST OUTPUT",
                            this.renderCopyBtn(
                              t,
                              "sub-out",
                              mdOut ||
                                [...thread].reverse().find((x) => x.kind === "assistant")?.fullText ||
                                ""
                            )
                          )
                        )
                        .child(
                          monoBlock(
                            t,
                            "sub-out-box",
                            mdOut ||
                              [...thread].reverse().find((x) => x.kind === "assistant")?.fullText ||
                              "(no output yet)",
                            560
                          )
                        )
                    : v_flex()
                        .gap(8)
                        .when((sd?.runningTools?.length ?? 0) > 0, (el) =>
                          el.child(this.renderRunningTools(t, sd.runningTools, true))
                        )
                        .when(!sa.jsonlPath, (el) =>
                          el.child(
                            div()
                              .p(10)
                              .rounded(8)
                              .bg(t.surface)
                              .border_1()
                              .border_color(t.border)
                              .text_size(S().secondary)
                              .text_color(t.muted)
                              .child("This subagent has no persisted .jsonl session file (e.g. a bash job or not started yet). Check the Assign tab for its prompt.")
                          )
                        )
                        .when(thread.length > 0, (el) =>
                          el.children(thread.map((item) => this.renderThreadItem(t, item)))
                        )
          )
      );
  }

  renderMainContent(t) {
    if (this.loading && !this.data) {
      return h_flex()
        .p(14)
        .gap(8)
        .items_center()
        .text_size(S().secondary)
        .text_color(t.muted)
        .child(icon("ring", 14, t.muted).spin(900))
        .child("Inspecting OMP session…");
    }

    if (this.error) {
      return v_flex()
        .p(12)
        .gap(8)
        .child(div().text_size(S().secondary).text_color(t.ansi1).child(`Error: ${this.error}`));
    }

    if (!this.data || !this.data.found) {
      return v_flex()
        .p(14)
        .gap(10)
        .child(
          div()
            .text_size(S().body)
            .font_semibold()
            .text_color(t.foreground)
            .child("No OMP session matched this terminal")
        )
        .child(
          div()
            .text_size(S().secondary)
            .text_color(t.muted)
            .child("Focus a terminal running OMP, or click the session pill above to pick a recent OMP session.")
        );
    }

    const d = this.data;

    if (this.tab === "overview") {
      const subs = d.subagents || [];
      const runningSubs = subs.filter((s) => s.status === "running").length;
      const assigns = d.assigns || [];

      return v_flex()
        .gap(10)
        .when(Boolean(d.blocked), (el) =>
          el.child(
            v_flex()
              .p(9)
              .gap(4)
              .rounded(8)
              .bg(t.surface)
              .border_1()
              .border_color(t.blocked || t.ansi3)
              .child(
                div()
                  .text_size(S().label)
                  .font_semibold()
                  .text_color(t.blocked || t.ansi3)
                  .child("WAITING FOR USER")
              )
              .child(
                div()
                  .text_size(S().secondary)
                  .text_color(t.foreground)
                  .child(d.blocked.reason || "Blocked")
              )
          )
        )
        .child(this.renderRunningTools(t, d.runningTools))
        .child(this.renderTodos(t, d.todos))
        .child(
          v_flex()
            .gap(6)
            .child(
              sectionHeader(
                t,
                "SUBAGENTS",
                h_flex()
                  .gap(6)
                  .items_center()
                  .when(runningSubs > 0, (el) =>
                    el.child(pill(`${runningSubs} running`, t.working || t.accent, t.selected))
                  )
                  .when(subs.length > 0, (el) =>
                    el.child(
                      h_flex()
                        .id("ov-all-subs")
                        .text_size(S().label)
                        .text_color(t.accent)
                        .cursor_pointer()
                        .on_mouse_down("left", stop)
                        .on_click((_e, cx) => {
                          this.tab = "subagents";
                          cx.notify();
                        })
                        .child(`View all (${subs.length}) →`)
                    )
                  )
              )
            )
            .when(subs.length === 0, (el) =>
              el.child(
                div()
                  .p(10)
                  .rounded(8)
                  .bg(t.surface)
                  .border_1()
                  .border_color(t.border)
                  .text_size(S().secondary)
                  .text_color(t.muted)
                  .child("No subagents spawned in this session.")
              )
            )
            .children(subs.slice(0, 6).map((sa) => this.renderSubagentCard(t, sa, "ov-sa")))
        )
        .when(assigns.length > 0, (el) =>
          el.child(
            v_flex()
              .gap(6)
              .child(
                sectionHeader(
                  t,
                  "RECENT ASSIGNS & REPLIES",
                  h_flex()
                    .id("ov-all-assigns")
                    .text_size(S().label)
                    .text_color(t.accent)
                    .cursor_pointer()
                    .on_mouse_down("left", stop)
                    .on_click((_e, cx) => {
                      this.tab = "assigns";
                      cx.notify();
                    })
                    .child(`All (${assigns.length}) →`)
                )
              )
              .children(assigns.slice(-4).reverse().map((a) => this.renderAssignCard(t, a)))
          )
        )
        .when((d.recentTools?.length ?? 0) > 0, (el) =>
          el.child(this.renderRecentTools(t, d.recentTools))
        );
    }

    if (this.tab === "subagents") {
      const all = d.subagents || [];
      const filtered =
        this.subagentFilter === "all"
          ? all
          : all.filter((s) => s.status === this.subagentFilter);

      return v_flex()
        .gap(8)
        .child(
          filterBar(
            t,
            "sa-filter",
            [
              ["all", `All (${all.length})`],
              ["running", `Running (${all.filter((s) => s.status === "running").length})`],
              ["completed", `Done (${all.filter((s) => s.status === "completed").length})`],
              ["failed", `Failed (${all.filter((s) => s.status === "failed").length})`],
            ],
            this.subagentFilter,
            (k, cx) => {
              this.subagentFilter = k;
              cx.notify();
            }
          )
        )
        .when(filtered.length === 0, (el) =>
          el.child(
            div()
              .p(12)
              .text_size(S().secondary)
              .text_color(t.muted)
              .child("No subagents match this filter.")
          )
        )
        .children(filtered.map((sa) => this.renderSubagentCard(t, sa, "list-sa")));
    }

    if (this.tab === "assigns") {
      const all = [...(d.assigns || [])].reverse();
      const filtered =
        this.assignFilter === "all"
          ? all
          : all.filter((a) =>
              this.assignFilter === "steer"
                ? a.kind === "steer" || a.kind === "advisor"
                : a.kind === this.assignFilter
            );

      return v_flex()
        .gap(8)
        .child(
          filterBar(
            t,
            "asg-filter",
            [
              ["all", `All (${all.length})`],
              ["assign", `Assigns (${all.filter((a) => a.kind === "assign").length})`],
              ["response", `Replies (${all.filter((a) => a.kind === "response").length})`],
              ["steer", `Steers (${all.filter((a) => a.kind === "steer" || a.kind === "advisor").length})`],
            ],
            this.assignFilter,
            (k, cx) => {
              this.assignFilter = k;
              cx.notify();
            }
          )
        )
        .when(filtered.length === 0, (el) =>
          el.child(
            div()
              .p(12)
              .text_size(S().secondary)
              .text_color(t.muted)
              .child("No assigns, steers, or subagent replies in this session yet.")
          )
        )
        .children(filtered.map((item) => this.renderAssignCard(t, item)));
    }

    // Thread tab
    const allThread = [...(d.thread || [])].reverse();
    const filteredThread =
      this.threadFilter === "all"
        ? allThread
        : this.threadFilter === "messages"
          ? allThread.filter((x) => x.kind === "user" || x.kind === "assistant" || x.kind === "async")
          : this.threadFilter === "tools"
            ? allThread.filter((x) => x.kind === "tool")
            : allThread.filter((x) => x.kind === "thinking");

    return v_flex()
      .gap(6)
      .child(
        filterBar(
          t,
          "th-filter",
          [
            ["all", `All (${allThread.length})`],
            ["messages", "Messages"],
            ["tools", "Tools"],
            ["thinking", "Thinking"],
          ],
          this.threadFilter,
          (k, cx) => {
            this.threadFilter = k;
            cx.notify();
          }
        )
      )
      .when((d.threadTotal || 0) > (d.thread?.length || 0), (el) =>
        el.child(
          div()
            .text_size(S().label)
            .text_color(t.dim || t.muted)
            .child(`Showing latest ${d.thread.length} of ${d.threadTotal} events (newest first)`)
        )
      )
      .children(filteredThread.map((item) => this.renderThreadItem(t, item)));
  }

  render(cx) {
    if (this.role === "toggle") return renderToggle();

    const t = theme();
    const win = appWindow();
    const fctx = getFocusedContext();
    const key = `${fctx.terminal}|${fctx.cwd}|${fctx.status}|${this.manualSession || "auto"}`;

    if (!checking()) {
      if (win && win.visible && !this.pollTimer) {
        this.schedulePoll(cx);
      }
      if (key !== this.lastKey) {
        this.lastKey = key;
        cx.spawn(async (cx) => {
          await cx.sleep(0);
          this.refresh(cx);
        });
      }
    }

    // Drill-down into a subagent's Session
    if (this.selectedSubagent) {
      return this.renderSubagentDetail(t);
    }

    const d = this.data;
    const meta = d?.meta || {};
    const subsCount = d?.subagents?.length ?? 0;
    const runningSubsCount = (d?.subagents || []).filter((s) => s.status === "running").length;
    const assignsCount = d?.assigns?.length ?? 0;
    const threadCount = d?.threadTotal ?? d?.thread?.length ?? 0;
    const liveStatus = d?.terminalStatus || fctx.status || "idle";
    const stColor = statusColor(liveStatus, t);
    const totalTokens = (meta.usage?.input || 0) + (meta.usage?.output || 0);

    return v_flex()
      .size_full()
      .bg(t.background)
      .child(
        // Top Header Bar
        h_flex()
          .flex_none()
          .h(38)
          .px(10)
          .gap(7)
          .items_center()
          .border_b_1()
          .border_color(t.border)
          .bg(t.chrome)
          .child(
            liveStatus === "working"
              ? icon("ring", 13, stColor).spin(900)
              : dot(stColor, 8)
          )
          .child(
            div()
              .text_size(S().title)
              .font_semibold()
              .text_color(t.foreground)
              .child("OMP")
          )
          .child(
            // Session picker trigger
            h_flex()
              .id("session-picker-btn")
              .flex_1()
              .min_w(0)
              .h(24)
              .px(7)
              .gap(5)
              .items_center()
              .rounded(6)
              .bg(this.showSessionPicker ? t.selected : t.surface)
              .border_1()
              .border_color(this.showSessionPicker ? t.accent : t.border)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => {
                this.showSessionPicker = !this.showSessionPicker;
                cx.notify();
              })
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(S().label)
                  .text_color(t.foreground)
                  .child(
                    meta.title ||
                      (fctx.terminal ? `${fctx.terminal} · ${liveStatus}` : "Select session…")
                  )
              )
              .child(icon(this.showSessionPicker ? "chevron-down" : "chevron-right", 11, t.muted))
          )
          .child(
            h_flex()
              .id("omp-refresh")
              .size(24)
              .flex_none()
              .items_center()
              .justify_center()
              .rounded(5)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.refresh(cx))
              .child(icon("refresh", 13, t.muted))
          )
          .child(
            h_flex()
              .id("omp-close")
              .size(24)
              .flex_none()
              .items_center()
              .justify_center()
              .rounded(5)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click(() => run("layout.hide", { id: PANEL_ID }))
              .child(icon("close", 13, t.muted))
          )
      )
      .when(this.showSessionPicker, (el) => el.child(this.renderSessionPicker(t)))
      .when(Boolean(d?.found), (el) =>
        el.child(
          // Session Metadata Strip
          h_flex()
            .flex_none()
            .px(10)
            .py(5)
            .gap(6)
            .flex_wrap()
            .items_center()
            .border_b_1()
            .border_color(t.border)
            .bg(t.surface)
            .when(Boolean(meta.model), (row) =>
              row.child(
                div()
                  .font_family(monoFont())
                  .text_size(S().label)
                  .text_color(t.foreground)
                  .child(shortModel(meta.model))
              )
            )
            .when(Boolean(meta.thinkingLevel), (row) =>
              row.child(pill(meta.thinkingLevel, t.muted, t.chrome))
            )
            .when(meta.turnCount > 0, (row) =>
              row.child(pill(`${meta.turnCount}t`, t.muted, t.chrome))
            )
            .when(totalTokens > 0, (row) =>
              row.child(pill(`${formatTokens(totalTokens)} tok`, t.muted, t.chrome))
            )
            .when(Boolean(d?.bridgeLive), (row) =>
              row.child(pill("live", t.done || t.ansi2, t.chrome))
            )
            .when(Boolean(this.manualSession), (row) =>
              row.child(pill("pinned", t.accent, t.chrome))
            )
        )
      )
      .child(
        tabBar(
          t,
          "omp-tabs",
          [
            ["overview", "Overview", d?.runningTools?.length ? `${d.runningTools.length}` : null],
            ["subagents", "Subagents", runningSubsCount ? `${runningSubsCount}/${subsCount}` : subsCount || null],
            ["assigns", "Assigns", assignsCount || null],
            ["thread", "Thread", threadCount || null],
          ],
          this.tab,
          (k, cx) => {
            this.tab = k;
            cx.notify();
          }
        )
      )
      .child(
        div()
          .id("omp-body")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(10)
          .child(this.renderMainContent(t))
      );
  }
}
