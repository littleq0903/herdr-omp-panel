#!/usr/bin/env python3
"""Fast inspector for OMP (oh-my-pi) session JSONL files, subagents, todos, tools, and threads."""

import argparse
import json
import os
import pathlib
import re
import sys
import time
from datetime import datetime

HOME = pathlib.Path.home()
SESSIONS_ROOT = HOME / ".omp" / "agent" / "sessions"
BRIDGE_DIR = HOME / ".omp" / "run" / "herdr-panel" / "terminals"

MAX_TEXT = 24000
MAX_THREAD_ITEMS = 160


def parse_ts(val):
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return int(val if val > 1e11 else val * 1000)
    if isinstance(val, str):
        try:
            s = val.replace("Z", "+00:00")
            return int(datetime.fromisoformat(s).timestamp() * 1000)
        except Exception:
            return None
    return None


def clip(text, limit=MAX_TEXT):
    if text is None:
        return ""
    s = str(text)
    if len(s) <= limit:
        return s
    return s[:limit] + f"\n… ({len(s) - limit} more chars)"


def one_line(text, limit=120):
    if not text:
        return ""
    s = " ".join(str(text).split())
    return s if len(s) <= limit else s[: limit - 1] + "…"


def pid_alive(pid):
    if not isinstance(pid, int) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def clean_terminal_title(title):
    if not title:
        return ""
    # Strip leading "π ⠙ " or spinner/glyph prefix
    s = re.sub(r"^[\sπ⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏●○◉◎⚡✓✗\[\]!.]+", "", title).strip()
    return s


def read_jsonl_head(path: pathlib.Path, max_lines=6):
    meta = {"title": "", "cwd": "", "id": "", "timestamp": None, "parentSession": None}
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            for i, line in enumerate(f):
                if i >= max_lines:
                    break
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                t = obj.get("type")
                if t == "title":
                    meta["title"] = obj.get("title") or ""
                elif t == "session":
                    meta["id"] = obj.get("id") or ""
                    meta["cwd"] = obj.get("cwd") or ""
                    meta["timestamp"] = parse_ts(obj.get("timestamp"))
                    meta["parentSession"] = obj.get("parentSession")
    except OSError:
        pass
    return meta


def encode_cwd_candidates(cwd: str):
    if not cwd:
        return []
    cwd = os.path.normpath(cwd)
    home_str = str(HOME)
    out = []
    if cwd == home_str:
        out.extend(["-", "--"])
    elif cwd.startswith(home_str + "/"):
        rel = cwd[len(home_str):]  # starts with /
        out.append(rel.replace("/", "-"))
    # Non-home paths often use --<path-without-leading-slash>--
    no_lead = cwd.lstrip("/").replace("/", "-")
    out.append(f"--{no_lead}--")
    out.append(f"-{no_lead}")
    return out


def read_bridge(terminal_id: str):
    if not terminal_id:
        return None
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", terminal_id)
    p = BRIDGE_DIR / f"{safe}.json"
    if not p.exists():
        return None
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        if pid_alive(data.get("pid")):
            return data
    except Exception:
        pass
    return None


def find_session_dir_for_cwd(cwd: str):
    if not SESSIONS_ROOT.exists() or not cwd:
        return None
    for name in encode_cwd_candidates(cwd):
        cand = SESSIONS_ROOT / name
        if cand.is_dir():
            return cand
    # Fallback: check recently modified session dirs for matching cwd
    norm_cwd = os.path.normpath(cwd)
    try:
        dirs = sorted(
            [d for d in SESSIONS_ROOT.iterdir() if d.is_dir()],
            key=lambda d: d.stat().st_mtime,
            reverse=True,
        )[:40]
    except OSError:
        return None
    for d in dirs:
        jsonls = sorted(d.glob("*.jsonl"), key=lambda f: f.stat().st_mtime, reverse=True)
        if not jsonls:
            continue
        head = read_jsonl_head(jsonls[0], 3)
        if head["cwd"] and os.path.normpath(head["cwd"]) == norm_cwd:
            return d
    return None


def list_recent_sessions(preferred_dir: pathlib.Path | None, limit=14):
    seen = set()
    items = []

    def add_file(f: pathlib.Path, same_cwd: bool):
        sp = str(f)
        if sp in seen:
            return
        seen.add(sp)
        try:
            st = f.stat()
        except OSError:
            return
        head = read_jsonl_head(f, 3)
        items.append({
            "path": sp,
            "id": head["id"] or f.stem,
            "title": head["title"] or f.stem,
            "cwd": head["cwd"],
            "mtime": int(st.st_mtime * 1000),
            "size": st.st_size,
            "sameCwd": same_cwd,
        })

    if preferred_dir and preferred_dir.is_dir():
        for f in sorted(preferred_dir.glob("*.jsonl"), key=lambda x: x.stat().st_mtime, reverse=True)[:8]:
            add_file(f, True)

    if SESSIONS_ROOT.exists():
        try:
            dirs = sorted(
                [d for d in SESSIONS_ROOT.iterdir() if d.is_dir() and not d.name.startswith("-tmp-")],
                key=lambda d: d.stat().st_mtime,
                reverse=True,
            )[:20]
            for d in dirs:
                if len(items) >= limit:
                    break
                jsonls = sorted(d.glob("*.jsonl"), key=lambda x: x.stat().st_mtime, reverse=True)
                if jsonls:
                    add_file(jsonls[0], preferred_dir is not None and d == preferred_dir)
        except OSError:
            pass

    items.sort(key=lambda x: (not x["sameCwd"], -x["mtime"]))
    return items[:limit]


def resolve_session_file(terminal_id: str, cwd: str, title: str, explicit_session: str):
    bridge = read_bridge(terminal_id)
    if explicit_session:
        p = pathlib.Path(explicit_session)
        if p.is_file():
            return p, bridge if (bridge and bridge.get("sessionFile") == str(p)) else None, "explicit"

    if bridge and bridge.get("sessionFile"):
        p = pathlib.Path(bridge["sessionFile"])
        if p.is_file():
            return p, bridge, "bridge"

    sess_dir = find_session_dir_for_cwd(cwd)
    if sess_dir:
        jsonls = sorted(sess_dir.glob("*.jsonl"), key=lambda x: x.stat().st_mtime, reverse=True)
        if jsonls:
            cleaned = clean_terminal_title(title)
            if cleaned:
                for f in jsonls[:12]:
                    head = read_jsonl_head(f, 3)
                    ht = clean_terminal_title(head["title"])
                    if ht and (ht == cleaned or cleaned in ht or ht in cleaned):
                        return f, None, "title-match"
            return jsonls[0], None, "cwd-latest"

    return None, bridge, "none"


def extract_text_from_content(content):
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                t = item.get("type")
                if t == "text" and item.get("text"):
                    parts.append(str(item["text"]))
                elif t == "image":
                    parts.append("[image]")
        return "\n".join(parts)
    return json.dumps(content, ensure_ascii=False)


def summarize_tool_args(tool_name: str, args):
    if not isinstance(args, dict):
        return one_line(args, 100)
    if isinstance(args.get("i"), str) and args["i"].strip():
        return one_line(args["i"], 120)
    if tool_name == "bash" and isinstance(args.get("command"), str):
        return one_line(args["command"], 120)
    if isinstance(args.get("path"), str):
        return one_line(args["path"], 120)
    if isinstance(args.get("pattern"), str):
        return one_line(args["pattern"], 100)
    if isinstance(args.get("query"), str):
        return one_line(args["query"], 100)
    if tool_name == "task" and isinstance(args.get("tasks"), list):
        names = [t.get("name") or t.get("agent") or "task" for t in args["tasks"] if isinstance(t, dict)]
        return one_line("spawn: " + ", ".join(names), 120)
    if tool_name == "todo" and isinstance(args.get("op"), str):
        return f"todo {args['op']}"
    return one_line(json.dumps(args, ensure_ascii=False), 110)


def parse_session_jsonl(jsonl_path: pathlib.Path, is_active_terminal: bool = False, bridge=None, scan_subagents: bool = True):
    now_ms = int(time.time() * 1000)
    meta = {
        "sessionId": jsonl_path.stem,
        "sessionFile": str(jsonl_path),
        "sessionDir": str(jsonl_path.with_suffix("")),
        "title": "",
        "cwd": "",
        "model": "",
        "thinkingLevel": "",
        "agent": None,
        "modelRole": None,
        "readOnly": False,
        "parentSession": None,
        "startedAt": None,
        "updatedAt": int(jsonl_path.stat().st_mtime * 1000) if jsonl_path.exists() else now_ms,
        "turnCount": 0,
        "entryCount": 0,
        "usage": {"input": 0, "output": 0, "cacheRead": 0, "cost": 0.0},
    }

    assign_init = None
    todos = None
    tool_starts = {}  # toolCallId -> info
    tool_results = {}  # toolCallId -> info
    tool_order = []  # ordered toolCallIds
    subagents = {}  # id -> dict
    assigns = []
    thread = []

    last_completed_turn_ts = 0

    def ensure_subagent(sid: str):
        if sid not in subagents:
            subagents[sid] = {
                "id": sid,
                "name": sid,
                "agent": "task",
                "model": "",
                "modelRole": "",
                "status": "unknown",
                "task": "",
                "context": "",
                "durationMs": None,
                "startedAt": None,
                "endedAt": None,
                "jsonlPath": None,
                "mdPath": None,
                "toolCount": 0,
                "turnCount": 0,
                "runningTools": [],
                "lastOutput": "",
                "hasSessionFile": False,
            }
        return subagents[sid]

    try:
        with open(jsonl_path, "r", encoding="utf-8", errors="replace") as f:
            for line_no, raw_line in enumerate(f):
                raw_line = raw_line.strip()
                if not raw_line:
                    continue
                try:
                    entry = json.loads(raw_line)
                except Exception:
                    continue

                meta["entryCount"] += 1
                etype = entry.get("type")
                ets = parse_ts(entry.get("timestamp"))
                eid = entry.get("id") or f"line-{line_no}"

                if etype == "title":
                    if entry.get("title"):
                        meta["title"] = entry["title"]
                elif etype == "title_change":
                    if entry.get("title"):
                        meta["title"] = entry["title"]
                elif etype == "session":
                    meta["sessionId"] = entry.get("id") or meta["sessionId"]
                    meta["cwd"] = entry.get("cwd") or meta["cwd"]
                    meta["startedAt"] = parse_ts(entry.get("timestamp"))
                    meta["parentSession"] = entry.get("parentSession")
                elif etype == "model_change":
                    if entry.get("model"):
                        meta["model"] = entry["model"]
                elif etype == "thinking_level_change":
                    if entry.get("thinkingLevel"):
                        meta["thinkingLevel"] = entry["thinkingLevel"]
                elif etype == "session_init":
                    meta["agent"] = entry.get("agent")
                    meta["modelRole"] = entry.get("modelRole")
                    meta["readOnly"] = bool(entry.get("readOnly"))
                    if entry.get("resolvedModel"):
                        meta["model"] = entry["resolvedModel"]
                    assign_init = {
                        "task": clip(entry.get("task") or ""),
                        "context": clip(entry.get("context") or ""),
                        "agent": entry.get("agent") or "task",
                        "modelRole": entry.get("modelRole") or "",
                        "readOnly": bool(entry.get("readOnly")),
                    }
                elif etype == "model_usage":
                    u = entry.get("usage") or {}
                    if isinstance(u, dict):
                        meta["usage"]["input"] += int(u.get("input", 0) or 0)
                        meta["usage"]["output"] += int(u.get("output", 0) or 0)
                        meta["usage"]["cacheRead"] += int(u.get("cacheRead", 0) or 0)
                        c = u.get("cost")
                        if isinstance(c, dict):
                            meta["usage"]["cost"] += float(c.get("total", 0) or 0)
                        elif isinstance(c, (int, float)):
                            meta["usage"]["cost"] += float(c)
                elif etype == "custom":
                    ct = entry.get("customType")
                    data = entry.get("data")
                    if ct == "tool_execution_start" and isinstance(data, dict):
                        tcid = str(data.get("toolCallId") or f"tc-{line_no}")
                        tname = str(data.get("toolName") or "tool")
                        targs = data.get("args")
                        started = parse_ts(data.get("startedAt")) or ets or now_ms
                        intent = str(data.get("intent") or "").strip()
                        if tcid not in tool_starts:
                            tool_order.append(tcid)
                        tool_starts[tcid] = {
                            "toolCallId": tcid,
                            "toolName": tname,
                            "intent": intent,
                            "summary": intent or summarize_tool_args(tname, targs),
                            "argsText": clip(json.dumps(targs, ensure_ascii=False, indent=2) if targs is not None else "", 12000),
                            "startedAt": started,
                        }
                    elif ct == "job_result" and isinstance(data, dict):
                        res = data.get("result") or {}
                        details = res.get("details") if isinstance(res, dict) else {}
                        progress = details.get("progress") if isinstance(details, dict) else []
                        if isinstance(progress, list):
                            for pr in progress:
                                if not isinstance(pr, dict):
                                    continue
                                sid = str(pr.get("id") or "")
                                if not sid:
                                    continue
                                sa = ensure_subagent(sid)
                                if pr.get("agent"):
                                    sa["agent"] = pr["agent"]
                                if pr.get("modelRole"):
                                    sa["modelRole"] = pr["modelRole"]
                                if pr.get("status"):
                                    sa["status"] = pr["status"]
                                if pr.get("task") and not sa["task"]:
                                    sa["task"] = clip(pr["task"])
                                if isinstance(details.get("totalDurationMs"), (int, float)):
                                    sa["durationMs"] = int(details["totalDurationMs"])
                                sa["endedAt"] = ets
                    elif ct == "vibe-session-lifecycle" and isinstance(data, dict):
                        sid = str(data.get("id") or "")
                        if sid:
                            sa = ensure_subagent(sid)
                            sa["agent"] = str(data.get("agent") or sa["agent"])
                            if data.get("action") == "spawn":
                                sa["status"] = "running" if sa["status"] == "unknown" else sa["status"]
                                sa["startedAt"] = parse_ts(data.get("createdAt")) or ets
                            elif data.get("action") in ("complete", "done", "exit"):
                                sa["status"] = "completed"
                                sa["endedAt"] = ets
                elif etype == "custom_message":
                    ct = str(entry.get("customType") or "notice")
                    content = extract_text_from_content(entry.get("content"))
                    details = entry.get("details")
                    if ct == "async-result":
                        jobs = details.get("jobs") if isinstance(details, dict) else None
                        if isinstance(jobs, list) and jobs:
                            for jb in jobs:
                                if not isinstance(jb, dict):
                                    continue
                                sid = str(jb.get("agentId") or jb.get("jobId") or "")
                                if sid:
                                    sa = ensure_subagent(sid)
                                    st = str(jb.get("status") or "completed")
                                    sa["status"] = st
                                    sa["endedAt"] = ets
                                    if not sa["lastOutput"]:
                                        sa["lastOutput"] = one_line(content, 180)
                                    assigns.append({
                                        "id": f"resp-{eid}-{sid}",
                                        "kind": "response",
                                        "timestamp": ets,
                                        "from": sid,
                                        "to": "Main",
                                        "title": f"{sid} → Main ({st})",
                                        "status": st,
                                        "summary": one_line(content, 140),
                                        "fullText": clip(content),
                                    })
                        else:
                            m = re.search(r'<task-result\s+[^>]*id="([^"]+)"[^>]*status="([^"]+)"', content)
                            sid = m.group(1) if m else "BackgroundJob"
                            st = m.group(2) if m else "completed"
                            if m:
                                sa = ensure_subagent(sid)
                                sa["status"] = st
                                sa["endedAt"] = ets
                                sa["lastOutput"] = one_line(content, 180)
                            assigns.append({
                                "id": f"resp-{eid}",
                                "kind": "response",
                                "timestamp": ets,
                                "from": sid,
                                "to": "Main",
                                "title": f"{sid} → Main ({st})",
                                "status": st,
                                "summary": one_line(content, 140),
                                "fullText": clip(content),
                            })
                        thread.append({
                            "id": f"cm-{eid}",
                            "kind": "async",
                            "timestamp": ets,
                            "title": "Async Result",
                            "badge": "async",
                            "status": "done",
                            "summary": one_line(content, 140),
                            "fullText": clip(content),
                        })
                    elif ct in ("btw-inject", "advisor"):
                        assigns.append({
                            "id": f"cm-{eid}",
                            "kind": "advisor" if ct == "advisor" else "steer",
                            "timestamp": ets,
                            "from": "Advisor" if ct == "advisor" else "User",
                            "to": "Main",
                            "title": "Advisor Note" if ct == "advisor" else "Injected Guidance",
                            "status": "info",
                            "summary": one_line(content, 140),
                            "fullText": clip(content),
                        })
                        thread.append({
                            "id": f"cm-{eid}",
                            "kind": "system",
                            "timestamp": ets,
                            "title": ct,
                            "badge": ct,
                            "status": "done",
                            "summary": one_line(content, 140),
                            "fullText": clip(content),
                        })
                elif etype == "message":
                    msg = entry.get("message") or {}
                    role = msg.get("role")
                    mts = parse_ts(msg.get("timestamp")) or ets

                    if role == "user":
                        meta["turnCount"] += 1
                        text = extract_text_from_content(msg.get("content"))
                        thread.append({
                            "id": f"u-{eid}",
                            "kind": "user",
                            "timestamp": mts,
                            "title": "User",
                            "badge": "user",
                            "status": "done",
                            "summary": one_line(text, 140),
                            "fullText": clip(text),
                        })
                    elif role == "assistant":
                        if msg.get("stopReason") in ("stop", "end_turn"):
                            last_completed_turn_ts = max(last_completed_turn_ts, mts or 0)
                        content_list = msg.get("content")
                        if not isinstance(content_list, list):
                            content_list = [{"type": "text", "text": str(content_list or "")}]
                        for idx, block in enumerate(content_list):
                            if not isinstance(block, dict):
                                continue
                            btype = block.get("type")
                            if btype == "thinking":
                                ttxt = str(block.get("thinking") or "").strip()
                                if ttxt:
                                    thread.append({
                                        "id": f"th-{eid}-{idx}",
                                        "kind": "thinking",
                                        "timestamp": mts,
                                        "title": "Thinking",
                                        "badge": "think",
                                        "status": "done",
                                        "summary": one_line(ttxt, 130),
                                        "fullText": clip(ttxt),
                                    })
                            elif btype == "text":
                                ttxt = str(block.get("text") or "").strip()
                                if ttxt:
                                    thread.append({
                                        "id": f"a-{eid}-{idx}",
                                        "kind": "assistant",
                                        "timestamp": mts,
                                        "title": "Assistant",
                                        "badge": "assistant",
                                        "status": "done",
                                        "summary": one_line(ttxt, 140),
                                        "fullText": clip(ttxt),
                                    })
                            elif btype == "toolCall":
                                tcid = str(block.get("id") or f"tc-{eid}-{idx}")
                                tname = str(block.get("name") or "tool")
                                targs = block.get("arguments") or {}
                                intent = str(targs.get("i") or "").strip() if isinstance(targs, dict) else ""
                                summary = intent or summarize_tool_args(tname, targs)
                                args_text = clip(json.dumps(targs, ensure_ascii=False, indent=2), 12000)

                                if tcid not in tool_starts:
                                    tool_order.append(tcid)
                                    tool_starts[tcid] = {
                                        "toolCallId": tcid,
                                        "toolName": tname,
                                        "intent": intent,
                                        "summary": summary,
                                        "argsText": args_text,
                                        "startedAt": mts or now_ms,
                                    }
                                else:
                                    if not tool_starts[tcid]["argsText"]:
                                        tool_starts[tcid]["argsText"] = args_text

                                # Detect task spawns (subagent assigns)
                                if tname == "task" and isinstance(targs, dict):
                                    ctx_text = str(targs.get("context") or "")
                                    tlist = targs.get("tasks") or []
                                    if isinstance(tlist, list):
                                        for ti, item in enumerate(tlist):
                                            if not isinstance(item, dict):
                                                continue
                                            sid = str(item.get("name") or f"Task-{ti + 1}")
                                            sa = ensure_subagent(sid)
                                            sa["agent"] = str(item.get("agent") or "task")
                                            sa["task"] = clip(str(item.get("task") or ""))
                                            sa["context"] = clip(ctx_text)
                                            if sa["status"] == "unknown":
                                                sa["status"] = "running"
                                            if not sa["startedAt"]:
                                                sa["startedAt"] = mts
                                            combined = ""
                                            if ctx_text:
                                                combined += f"# Shared Context\n{ctx_text}\n\n"
                                            combined += f"# Task\n{item.get('task') or ''}"
                                            if item.get("solutionSpace"):
                                                combined += f"\n\n# Solution Space\n{item['solutionSpace']}"
                                            assigns.append({
                                                "id": f"assign-{tcid}-{ti}",
                                                "kind": "assign",
                                                "timestamp": mts,
                                                "from": "Main",
                                                "to": sid,
                                                "title": f"Main → {sid} ({sa['agent']})",
                                                "status": sa["status"],
                                                "summary": one_line(item.get("task") or intent or sid, 140),
                                                "fullText": clip(combined),
                                            })
                                # Detect direct agent:// message/steer
                                elif tname == "write" and isinstance(targs, dict):
                                    wpath = str(targs.get("path") or "")
                                    if wpath.startswith("agent://"):
                                        target = wpath[len("agent://"):]
                                        wcontent = str(targs.get("content") or "")
                                        assigns.append({
                                            "id": f"steer-{tcid}",
                                            "kind": "steer",
                                            "timestamp": mts,
                                            "from": "Main",
                                            "to": target,
                                            "title": f"Main → {target} (message)",
                                            "status": "sent",
                                            "summary": one_line(wcontent, 140),
                                            "fullText": clip(wcontent),
                                        })
                                elif tname == "vibe_send" and isinstance(targs, dict):
                                    target = str(targs.get("id") or targs.get("target") or "vibe")
                                    wcontent = str(targs.get("message") or targs.get("text") or "")
                                    assigns.append({
                                        "id": f"vibe-{tcid}",
                                        "kind": "steer",
                                        "timestamp": mts,
                                        "from": "Main",
                                        "to": target,
                                        "title": f"Main → {target} (vibe_send)",
                                        "status": "sent",
                                        "summary": one_line(wcontent, 140),
                                        "fullText": clip(wcontent),
                                    })

                                thread.append({
                                    "id": f"tc-{tcid}",
                                    "kind": "tool",
                                    "toolCallId": tcid,
                                    "toolName": tname,
                                    "timestamp": mts,
                                    "title": tname,
                                    "badge": tname,
                                    "status": "running",
                                    "summary": summary,
                                    "argsText": args_text,
                                    "resultText": "",
                                    "fullText": args_text,
                                })
                    elif role == "toolResult":
                        tcid = str(msg.get("toolCallId") or "")
                        tname = str(msg.get("toolName") or "")
                        is_err = bool(msg.get("isError"))
                        rtext = extract_text_from_content(msg.get("content"))
                        details = msg.get("details")
                        tool_results[tcid] = {
                            "toolCallId": tcid,
                            "toolName": tname,
                            "isError": is_err,
                            "endedAt": mts or now_ms,
                            "resultText": clip(rtext, 16000),
                        }
                        # Parse latest todo state
                        if tname == "todo" and isinstance(details, dict) and isinstance(details.get("phases"), list):
                            phases = []
                            done_cnt = in_prog_cnt = pend_cnt = aband_cnt = 0
                            for ph in details["phases"]:
                                if not isinstance(ph, dict):
                                    continue
                                tasks_out = []
                                for tk in (ph.get("tasks") or []):
                                    if not isinstance(tk, dict):
                                        continue
                                    st = str(tk.get("status") or "pending")
                                    if st == "completed":
                                        done_cnt += 1
                                    elif st == "in_progress":
                                        in_prog_cnt += 1
                                    elif st == "abandoned":
                                        aband_cnt += 1
                                    else:
                                        pend_cnt += 1
                                    tasks_out.append({
                                        "content": str(tk.get("content") or ""),
                                        "status": st,
                                    })
                                phases.append({
                                    "name": str(ph.get("name") or "Tasks"),
                                    "tasks": tasks_out,
                                })
                            todos = {
                                "op": details.get("op"),
                                "phases": phases,
                                "done": done_cnt,
                                "inProgress": in_prog_cnt,
                                "pending": pend_cnt,
                                "abandoned": aband_cnt,
                                "total": done_cnt + in_prog_cnt + pend_cnt + aband_cnt,
                            }
                        # Parse task toolResult progress
                        if tname == "task" and isinstance(details, dict) and isinstance(details.get("progress"), list):
                            for pr in details["progress"]:
                                if not isinstance(pr, dict):
                                    continue
                                sid = str(pr.get("id") or "")
                                if not sid:
                                    continue
                                sa = ensure_subagent(sid)
                                if pr.get("agent"):
                                    sa["agent"] = pr["agent"]
                                if pr.get("modelRole"):
                                    sa["modelRole"] = pr["modelRole"]
                                st = pr.get("status")
                                if st and sa["status"] in ("unknown", "pending"):
                                    sa["status"] = st
                                if pr.get("task") and not sa["task"]:
                                    sa["task"] = clip(pr["task"])
    except OSError as exc:
        return {"error": str(exc), "meta": meta}

    # Pair tool results into thread items
    for item in thread:
        if item.get("kind") == "tool":
            tcid = item.get("toolCallId")
            res = tool_results.get(tcid)
            if res:
                item["status"] = "error" if res["isError"] else "done"
                item["resultText"] = res["resultText"]
                item["endedAt"] = res["endedAt"]
            elif not is_active_terminal:
                item["status"] = "interrupted"

    # Build runningTools & recentTools
    running_tools = []
    seen_running = set()

    if bridge and isinstance(bridge.get("runningTools"), list):
        for rt in bridge["runningTools"]:
            if not isinstance(rt, dict):
                continue
            tcid = str(rt.get("toolCallId") or "")
            seen_running.add(tcid)
            running_tools.append({
                "toolCallId": tcid,
                "toolName": str(rt.get("toolName") or "tool"),
                "intent": str(rt.get("intent") or ""),
                "summary": str(rt.get("summary") or rt.get("intent") or ""),
                "startedAt": parse_ts(rt.get("startedAt")) or now_ms,
                "source": "Main",
                "subagentId": None,
            })

    # Also detect running tools directly from JSONL if terminal is active (or bridge not present)
    bridge_active = bool(bridge and bridge.get("agentActive"))
    allow_jsonl_running = is_active_terminal or bridge_active
    if allow_jsonl_running:
        for tcid in tool_order:
            if tcid in tool_results or tcid in seen_running:
                continue
            st = tool_starts[tcid]
            # Skip ancient unresolved tool calls from earlier interrupted turns
            if last_completed_turn_ts and st["startedAt"] < last_completed_turn_ts:
                continue
            seen_running.add(tcid)
            running_tools.append({
                "toolCallId": tcid,
                "toolName": st["toolName"],
                "intent": st["intent"],
                "summary": st["summary"],
                "startedAt": st["startedAt"],
                "source": "Main",
                "subagentId": None,
            })

    recent_tools = []
    for tcid in reversed(tool_order[-40:]):
        st = tool_starts[tcid]
        res = tool_results.get(tcid)
        if res:
            status = "error" if res["isError"] else "done"
            dur = max(0, res["endedAt"] - st["startedAt"]) if res["endedAt"] and st["startedAt"] else None
            recent_tools.append({
                "toolCallId": tcid,
                "toolName": st["toolName"],
                "intent": st["intent"],
                "summary": st["summary"],
                "status": status,
                "startedAt": st["startedAt"],
                "endedAt": res["endedAt"],
                "durationMs": dur,
                "argsText": st["argsText"],
                "resultText": res["resultText"],
                "isError": res["isError"],
            })
        else:
            recent_tools.append({
                "toolCallId": tcid,
                "toolName": st["toolName"],
                "intent": st["intent"],
                "summary": st["summary"],
                "status": "running" if tcid in seen_running else "interrupted",
                "startedAt": st["startedAt"],
                "endedAt": None,
                "durationMs": None,
                "argsText": st["argsText"],
                "resultText": "",
                "isError": False,
            })

    # Scan sibling session artifact directory for subagent .jsonl & .md files
    if scan_subagents:
        art_dir = jsonl_path.with_suffix("")
        if art_dir.is_dir():
            for child in sorted(art_dir.iterdir(), key=lambda x: x.stat().st_mtime if x.exists() else 0, reverse=True):
                if not child.is_file():
                    continue
                if child.suffix == ".jsonl" and child.name not in ("changes.jsonl",):
                    sid = child.stem
                    sa = ensure_subagent(sid)
                    sa["jsonlPath"] = str(child)
                    sa["hasSessionFile"] = True
                    md_cand = child.with_suffix(".md")
                    if md_cand.is_file():
                        sa["mdPath"] = str(md_cand)
                    # Lightweight scan of subagent jsonl for live status, model, toolCount, runningTools
                    sub_info = scan_subagent_summary(child, parent_active=allow_jsonl_running)
                    if sub_info["model"]:
                        sa["model"] = sub_info["model"]
                    if sub_info["agent"]:
                        sa["agent"] = sub_info["agent"]
                    if sub_info["modelRole"]:
                        sa["modelRole"] = sub_info["modelRole"]
                    if sub_info["task"] and not sa["task"]:
                        sa["task"] = sub_info["task"]
                    if sub_info["startedAt"] and not sa["startedAt"]:
                        sa["startedAt"] = sub_info["startedAt"]
                    sa["toolCount"] = sub_info["toolCount"]
                    sa["turnCount"] = sub_info["turnCount"]
                    sa["runningTools"] = sub_info["runningTools"]
                    if sub_info["lastOutput"] and not sa["lastOutput"]:
                        sa["lastOutput"] = sub_info["lastOutput"]
                    if sub_info["runningTools"]:
                        sa["status"] = "running"
                    elif sa["status"] in ("unknown", "pending"):
                        if sub_info["completed"]:
                            sa["status"] = "completed"
                        elif now_ms - sub_info["mtime"] < 15000:
                            sa["status"] = "running"
                        else:
                            sa["status"] = "completed"
                    elif sa["status"] == "running" and not sub_info["runningTools"]:
                        if sub_info["completed"] and (now_ms - sub_info["mtime"] > 20000):
                            sa["status"] = "completed"
                        elif not allow_jsonl_running and (now_ms - sub_info["mtime"] > 60000):
                            sa["status"] = "completed"
                    # Bubble active subagent tools into global runningTools!
                    if sa["status"] == "running":
                        for rt in sub_info["runningTools"]:
                            running_tools.append({
                                "toolCallId": rt["toolCallId"],
                                "toolName": rt["toolName"],
                                "intent": rt["intent"],
                                "summary": rt["summary"],
                                "startedAt": rt["startedAt"],
                                "source": sid,
                                "subagentId": sid,
                            })
                elif child.suffix == ".md":
                    sid = child.stem
                    if sid in subagents:
                        subagents[sid]["mdPath"] = str(child)

    # Sort subagents: running first, then newest startedAt
    status_rank = {"running": 0, "pending": 1, "failed": 2, "completed": 3, "aborted": 4, "unknown": 5}
    subagents_list = sorted(
        subagents.values(),
        key=lambda s: (status_rank.get(s["status"], 9), -(s["startedAt"] or 0)),
    )

    total_thread = len(thread)
    if total_thread > MAX_THREAD_ITEMS:
        thread = thread[-MAX_THREAD_ITEMS:]

    return {
        "meta": meta,
        "assignInit": assign_init,
        "blocked": bridge.get("blocked") if bridge else None,
        "runningTools": running_tools,
        "recentTools": recent_tools,
        "todos": todos,
        "subagents": subagents_list,
        "assigns": assigns,
        "thread": thread,
        "threadTotal": total_thread,
    }


def scan_subagent_summary(path: pathlib.Path, parent_active: bool):
    info = {
        "model": "",
        "agent": "",
        "modelRole": "",
        "task": "",
        "startedAt": None,
        "mtime": int(path.stat().st_mtime * 1000) if path.exists() else 0,
        "toolCount": 0,
        "turnCount": 0,
        "runningTools": [],
        "lastOutput": "",
        "completed": False,
    }
    starts = {}
    results = set()
    order = []
    last_stop = 0
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            for idx, line in enumerate(f):
                line = line.strip()
                if not line:
                    continue
                try:
                    e = json.loads(line)
                except Exception:
                    continue
                et = e.get("type")
                ts = parse_ts(e.get("timestamp"))
                if et == "session":
                    info["startedAt"] = ts
                elif et == "model_change" and e.get("model"):
                    info["model"] = e["model"]
                elif et == "session_init":
                    info["agent"] = e.get("agent") or ""
                    info["modelRole"] = e.get("modelRole") or ""
                    if e.get("resolvedModel"):
                        info["model"] = e["resolvedModel"]
                    if e.get("task"):
                        info["task"] = clip(e["task"], 4000)
                elif et == "custom" and e.get("customType") == "tool_execution_start":
                    d = e.get("data") or {}
                    tcid = str(d.get("toolCallId") or f"s-{idx}")
                    if tcid not in starts:
                        order.append(tcid)
                    starts[tcid] = {
                        "toolCallId": tcid,
                        "toolName": str(d.get("toolName") or "tool"),
                        "intent": str(d.get("intent") or "").strip(),
                        "summary": str(d.get("intent") or "").strip() or summarize_tool_args(str(d.get("toolName") or ""), d.get("args")),
                        "startedAt": parse_ts(d.get("startedAt")) or ts or info["mtime"],
                    }
                elif et == "message":
                    m = e.get("message") or {}
                    role = m.get("role")
                    mts = parse_ts(m.get("timestamp")) or ts or 0
                    if role == "user":
                        info["turnCount"] += 1
                    elif role == "assistant":
                        if m.get("stopReason") in ("stop", "end_turn"):
                            last_stop = max(last_stop, mts)
                            info["completed"] = True
                        for b in (m.get("content") or []):
                            if not isinstance(b, dict):
                                continue
                            if b.get("type") == "toolCall":
                                info["toolCount"] += 1
                                info["completed"] = False
                                tcid = str(b.get("id") or "")
                                if tcid and tcid not in starts:
                                    order.append(tcid)
                                    targs = b.get("arguments") or {}
                                    intent = str(targs.get("i") or "").strip() if isinstance(targs, dict) else ""
                                    starts[tcid] = {
                                        "toolCallId": tcid,
                                        "toolName": str(b.get("name") or "tool"),
                                        "intent": intent,
                                        "summary": intent or summarize_tool_args(str(b.get("name") or ""), targs),
                                        "startedAt": mts or info["mtime"],
                                    }
                            elif b.get("type") == "text" and b.get("text"):
                                info["lastOutput"] = one_line(b["text"], 180)
                    elif role == "toolResult":
                        tcid = str(m.get("toolCallId") or "")
                        if tcid:
                            results.add(tcid)
    except OSError:
        pass

    now_ms = int(time.time() * 1000)
    is_recent = (now_ms - info["mtime"]) < 300000
    if parent_active or is_recent:
        for tcid in order:
            if tcid in results:
                continue
            st = starts[tcid]
            if last_stop and st["startedAt"] < last_stop:
                continue
            info["runningTools"].append(st)
    return info


def cmd_snapshot(args):
    sess_file, bridge, resolved_by = resolve_session_file(
        args.terminal or "", args.cwd or "", args.title or "", args.session or ""
    )
    pref_dir = sess_file.parent if sess_file else find_session_dir_for_cwd(args.cwd or "")
    recent = list_recent_sessions(pref_dir)
    if not sess_file:
        out = {
            "found": False,
            "resolvedBy": resolved_by,
            "terminal": args.terminal,
            "cwd": args.cwd,
            "recentSessions": recent,
        }
        print(json.dumps(out, ensure_ascii=False))
        return

    is_active = (args.status in ("working", "blocked")) or bool(bridge and bridge.get("agentActive"))
    parsed = parse_session_jsonl(sess_file, is_active_terminal=is_active, bridge=bridge, scan_subagents=True)
    parsed["found"] = True
    parsed["resolvedBy"] = resolved_by
    parsed["bridgeLive"] = bool(bridge)
    parsed["terminal"] = args.terminal
    parsed["terminalStatus"] = args.status
    parsed["recentSessions"] = recent
    print(json.dumps(parsed, ensure_ascii=False))


def cmd_session(args):
    p = pathlib.Path(args.file)
    if not p.is_file():
        print(json.dumps({"found": False, "error": f"Session file not found: {args.file}"}))
        return
    parsed = parse_session_jsonl(p, is_active_terminal=bool(args.active), bridge=None, scan_subagents=False)
    md_path = p.with_suffix(".md")
    md_output = ""
    if md_path.is_file():
        try:
            md_output = clip(md_path.read_text(encoding="utf-8", errors="replace"), MAX_TEXT)
        except OSError:
            pass
    parsed["found"] = True
    parsed["mdOutput"] = md_output
    parsed["name"] = p.stem
    print(json.dumps(parsed, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_snap = sub.add_parser("snapshot")
    p_snap.add_argument("--terminal", default="")
    p_snap.add_argument("--cwd", default="")
    p_snap.add_argument("--title", default="")
    p_snap.add_argument("--status", default="")
    p_snap.add_argument("--session", default="")

    p_sess = sub.add_parser("session")
    p_sess.add_argument("--file", required=True)
    p_sess.add_argument("--active", action="store_true")

    args = parser.parse_args()
    if args.cmd == "snapshot":
        cmd_snapshot(args)
    elif args.cmd == "session":
        cmd_session(args)


if __name__ == "__main__":
    main()
