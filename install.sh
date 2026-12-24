#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
OMP_EXT_DIR="$HOME/.omp/agent/extensions"
MOD_DST="$HERDR_HOME/mods/omp-panel"

echo "Installing OMP extension bridge -> $OMP_EXT_DIR/herdr-omp-panel-bridge.ts"
mkdir -p "$OMP_EXT_DIR"
cp "$REPO_DIR/extension/herdr-omp-panel-bridge.ts" "$OMP_EXT_DIR/herdr-omp-panel-bridge.ts"

echo "Installing Herdr mod -> $MOD_DST"
mkdir -p "$MOD_DST/icons"
cp "$REPO_DIR/mod/mod.json" "$MOD_DST/mod.json"
cp "$REPO_DIR/mod/main.js" "$MOD_DST/main.js"
cp "$REPO_DIR/mod/inspect-omp.py" "$MOD_DST/inspect-omp.py"
chmod +x "$MOD_DST/inspect-omp.py"
cp "$REPO_DIR/mod/icons/"*.svg "$MOD_DST/icons/"

echo "Checking mod with herdr-app check..."
herdr-app check "$MOD_DST"

# Patch active personal layout if it's not a shipped layout
ACTIVE_LAYOUT="$(herdr-app status | python3 -c 'import json,sys; print(json.load(sys.stdin).get("layout",""))')"
LAYOUT_FILE="$HERDR_HOME/layouts/$ACTIVE_LAYOUT.json"
SHIPPED="main terminals win98"

if [[ -n "$ACTIVE_LAYOUT" && -f "$LAYOUT_FILE" ]]; then
  IS_SHIPPED=0
  for s in $SHIPPED; do
    if [[ "$ACTIVE_LAYOUT" == "$s" ]]; then
      IS_SHIPPED=1
      break
    fi
  done

  if [[ "$IS_SHIPPED" -eq 1 ]]; then
    CLONE_NAME="herdr-omp-panel"
    if [[ ! -f "$HERDR_HOME/layouts/$CLONE_NAME.json" ]]; then
      echo "Active layout '$ACTIVE_LAYOUT' is shipped; cloning to '$CLONE_NAME'..."
      herdr-app do layout.clone "{\"name\":\"$ACTIVE_LAYOUT\",\"as\":\"$CLONE_NAME\"}"
    else
      herdr-app do layout.switch "{\"name\":\"$CLONE_NAME\"}"
    fi
    LAYOUT_FILE="$HERDR_HOME/layouts/$CLONE_NAME.json"
  fi

  echo "Wiring omp-panel into layout: $LAYOUT_FILE"
  python3 - "$LAYOUT_FILE" <<'PY'
import json, pathlib, sys

path = pathlib.Path(sys.argv[1])
data = json.loads(path.read_text(encoding="utf-8"))

def find_node(node, node_id):
    if not isinstance(node, dict):
        return None
    if node.get("id") == node_id:
        return node
    for child in node.get("children") or []:
        hit = find_node(child, node_id)
        if hit:
            return hit
    return None

changed = False

# 1. Add toggle button in tabs-row if not already present
tabs_row = find_node(data, "tabs-row")
if tabs_row and isinstance(tabs_row.get("children"), list):
    if not find_node(tabs_row, "omp-panel-toggle"):
        tabs_row["children"].append({
            "id": "omp-panel-toggle",
            "type": "block",
            "content": {
                "mod": "omp-panel",
                "props": {"role": "toggle"}
            },
            "size": {"px": 74}
        })
        changed = True

# 2. Add right-side omp-panel column in work-body if not already present
work_body = find_node(data, "work-body")
if work_body and isinstance(work_body.get("children"), list):
    if not find_node(work_body, "omp-panel"):
        work_body["children"].append({
            "id": "omp-panel",
            "type": "column",
            "size": {"px": 420},
            "min": 320,
            "max": 760,
            "children": [
                {
                    "id": "omp-panel-view",
                    "type": "block",
                    "content": {
                        "mod": "omp-panel"
                    }
                }
            ]
        })
        changed = True

if changed:
    backup = path.with_suffix(".json.bak-before-omp-panel")
    if not backup.exists():
        backup.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print("Updated layout:", path)
else:
    print("Layout already wired:", path)
PY
else
  echo "Warning: could not determine active Herdr layout; please add mod 'omp-panel' manually."
fi

echo "Done! Checking Herdr status..."
herdr-app status
