// herdr-omp-panel-bridge: publishes live OMP session + running-tool telemetry
// for the Herdr OMP Panel mod (~/.omp/run/herdr-panel/terminals/<HC_TERMINAL_ID>.json).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface SessionManagerLike {
  getSessionId?: () => unknown;
  getSessionFile?: () => unknown;
}

interface ExtensionContextLike {
  hasUI?: boolean;
  cwd?: string;
  isIdle?: () => boolean;
  sessionManager?: SessionManagerLike;
}

interface ToolEventLike {
  toolCallId?: unknown;
  toolName?: unknown;
  args?: Record<string, unknown>;
  reason?: unknown;
}

interface PiExtensionApi {
  on: (event: string, handler: (event: ToolEventLike | undefined, ctx: ExtensionContextLike | undefined) => void) => void;
}

interface RunningToolEntry {
  toolCallId: string;
  toolName: string;
  intent: string;
  summary: string;
  startedAt: number;
}

const terminalId = process.env.HC_TERMINAL_ID;
// Do not let nested `omp` shells overwrite the pane's root OMP session state.
const nestedOmpSession = process.env.OMPCODE === "1";

const stateDir = path.join(os.homedir(), ".omp", "run", "herdr-panel", "terminals");
const stateFile = terminalId
  ? path.join(stateDir, `${terminalId.replace(/[^A-Za-z0-9._-]/g, "_")}.json`)
  : "";

function truncate(val: unknown, max = 240): string {
  if (val == null) return "";
  const s = typeof val === "string" ? val : JSON.stringify(val);
  return s.length > max ? s.slice(0, max) + "…" : s;
}

function summarizeArgs(toolName: string, args: Record<string, unknown> | undefined): string {
  if (!args || typeof args !== "object") return "";
  if (typeof args.i === "string" && args.i.trim()) return truncate(args.i.trim(), 120);
  if (toolName === "bash" && typeof args.command === "string") return truncate(args.command.trim(), 140);
  if (typeof args.path === "string") return truncate(args.path, 140);
  if (typeof args.pattern === "string") return truncate(args.pattern, 120);
  if (typeof args.query === "string") return truncate(args.query, 120);
  if (toolName === "task" && Array.isArray(args.tasks)) {
    const names = args.tasks
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const rec = item as Record<string, unknown>;
        return typeof rec.name === "string" ? rec.name : typeof rec.agent === "string" ? rec.agent : "task";
      })
      .filter(Boolean);
    return truncate(`spawn: ${names.join(", ")}`, 140);
  }
  if (toolName === "todo" && typeof args.op === "string") {
    return truncate(`todo ${args.op}`, 100);
  }
  return truncate(args, 140);
}

export default function (pi: PiExtensionApi): void {
  if (!terminalId || nestedOmpSession) return;

  let rootSession = false;
  let sessionId: string | null = null;
  let sessionFile: string | null = null;
  let cwd: string = process.cwd();
  let agentActive = false;
  let blocked: { reason: string; since: number } | null = null;
  const runningTools = new Map<string, RunningToolEntry>();
  let writeScheduled = false;

  function updateSessionRef(ctx: ExtensionContextLike | undefined) {
    const sm = ctx?.sessionManager;
    const id = sm?.getSessionId?.();
    const file = sm?.getSessionFile?.();
    if (typeof id === "string" && id) sessionId = id;
    if (typeof file === "string" && file) sessionFile = file;
    if (typeof ctx?.cwd === "string" && ctx.cwd) cwd = ctx.cwd;
    else cwd = process.cwd();
  }

  function flushNow() {
    writeScheduled = false;
    if (!stateFile) return;
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      const payload = {
        version: 1,
        terminalId,
        pid: process.pid,
        sessionId,
        sessionFile,
        cwd,
        agentActive,
        blocked,
        runningTools: Array.from(runningTools.values()),
        updatedAt: Date.now(),
      };
      const tmp = `${stateFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload));
      fs.renameSync(tmp, stateFile);
    } catch {
      // Never disrupt OMP execution if telemetry write fails.
    }
  }

  function scheduleFlush() {
    if (writeScheduled) return;
    writeScheduled = true;
    queueMicrotask(flushNow);
  }

  function activateRoot(ctx: ExtensionContextLike | undefined): boolean {
    if (ctx?.hasUI !== true) return false;
    rootSession = true;
    updateSessionRef(ctx);
    return true;
  }

  pi.on("session_start", (_event, ctx) => {
    if (!activateRoot(ctx)) return;
    agentActive = ctx?.isIdle?.() === false;
    scheduleFlush();
  });

  pi.on("session_switch", (_event, ctx) => {
    if (!activateRoot(ctx)) return;
    runningTools.clear();
    blocked = null;
    agentActive = false;
    scheduleFlush();
  });

  pi.on("agent_start", (_event, ctx) => {
    if (!rootSession && !activateRoot(ctx)) return;
    updateSessionRef(ctx);
    agentActive = true;
    blocked = null;
    scheduleFlush();
  });

  pi.on("tool_execution_start", (event, ctx) => {
    if (!rootSession && !activateRoot(ctx)) return;
    updateSessionRef(ctx);
    const toolName = typeof event?.toolName === "string" ? event.toolName : "tool";
    const id = typeof event?.toolCallId === "string" && event.toolCallId
      ? event.toolCallId
      : `${toolName}-${Date.now()}`;
    const args = event?.args;
    const intent = typeof args?.i === "string" ? args.i.trim() : "";
    runningTools.set(id, {
      toolCallId: id,
      toolName,
      intent,
      summary: summarizeArgs(toolName, args),
      startedAt: Date.now(),
    });
    if (toolName === "ask") {
      blocked = { reason: "Waiting for user answer (ask)", since: Date.now() };
    }
    scheduleFlush();
  });

  pi.on("tool_execution_end", (event) => {
    if (!rootSession) return;
    const id = typeof event?.toolCallId === "string" ? event.toolCallId : "";
    if (id) runningTools.delete(id);
    if (event?.toolName === "ask") blocked = null;
    scheduleFlush();
  });

  pi.on("tool_approval_requested", (event, ctx) => {
    if (!rootSession && !activateRoot(ctx)) return;
    const toolName = typeof event?.toolName === "string" ? event.toolName : "Tool";
    const reason = typeof event?.reason === "string" && event.reason ? event.reason : `${toolName} approval`;
    blocked = { reason, since: Date.now() };
    scheduleFlush();
  });

  pi.on("tool_approval_resolved", () => {
    if (!rootSession) return;
    blocked = null;
    scheduleFlush();
  });

  pi.on("agent_end", (_event, ctx) => {
    if (!rootSession) return;
    updateSessionRef(ctx);
    agentActive = false;
    blocked = null;
    runningTools.clear();
    scheduleFlush();
  });

  process.on("exit", () => {
    try {
      if (stateFile && fs.existsSync(stateFile)) {
        const raw = JSON.parse(fs.readFileSync(stateFile, "utf8")) as { pid?: number };
        if (raw?.pid === process.pid) {
          fs.unlinkSync(stateFile);
        }
      }
    } catch {
      // ignore
    }
  });
}
