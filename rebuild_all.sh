#!/bin/bash
set -e
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
DIR="$(cd "$(dirname "$0")" && pwd)"
PY="/usr/bin/python3"
NODE="$(which node || echo /opt/homebrew/bin/node)"

echo "=== [1/4] Python 语法检查 ==="
"$PY" -m py_compile "$DIR/server.py" "$DIR/build_wall.py"

echo "=== [2/4] 编译公考真题墙（含按考区分片） ==="
"$PY" "$DIR/build_wall.py"

echo "=== [3/4] 校验所有 JS 分片与最终 index.html 内联脚本 ==="
for f in "$DIR"/src/*.js "$DIR"/data/*.js "$DIR"/data/shards/*.js; do
  [ -f "$f" ] && "$NODE" --check "$f"
done

"$PY" - "$DIR/index.html" "$NODE" <<'EOF'
import re, subprocess, sys, tempfile, os
html = open(sys.argv[1], encoding="utf-8").read()
node = sys.argv[2]
scripts = re.findall(r"<script(?![^>]*\bsrc=)(?![^>]*type=[\"']application/json[\"'])[^>]*>(.*?)</script>", html, re.S | re.I)
assert scripts, "No inline scripts found in index.html!"
for i, code in enumerate(scripts):
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as tf:
        tf.write(code)
        p = tf.name
    try:
        subprocess.run([node, "--check", p], check=True)
    finally:
        os.unlink(p)
print(f"Verified {len(scripts)} inline <script> block(s) in index.html OK!")
EOF

echo "=== [4/4] 隔离冒烟测试 server.py (端口 18791) ==="
TMP_OBS="$(mktemp -d /tmp/gwy-smoke-obs.XXXXXX)"
GWY_PORT=18791 GWY_SITE_ROOT="$DIR" GWY_OBSIDIAN_ROOT="$TMP_OBS" "$PY" "$DIR/server.py" >/tmp/gwy-smoke.log 2>&1 &
SPID=$!
trap 'kill $SPID 2>/dev/null || true; rm -rf "$TMP_OBS" /tmp/gwy-smoke.log' EXIT
for i in $(seq 1 15); do
  curl -s http://127.0.0.1:18791/api/health >/dev/null 2>&1 && break
  sleep 0.2
done
"$PY" - "$TMP_OBS" <<'EOF'
import json, urllib.request, pathlib, sys
obs = pathlib.Path(sys.argv[1])
def req(path, data=None):
    r = urllib.request.Request(
        f"http://127.0.0.1:18791{path}",
        data=json.dumps(data).encode() if data is not None else None,
        headers={"Content-Type": "application/json"} if data is not None else {},
    )
    with urllib.request.urlopen(r, timeout=5) as resp:
        return json.loads(resp.read().decode())

h = req("/api/health")
assert h["ok"], h
s = req("/api/store/set", {"key": "gwy_wall_v1_state", "value": json.dumps({"marks": {"test-1": "ok"}})})
assert s["ok"], s
a = req("/api/store/all")
assert "gwy_wall_v1_state" in a["keys"], a
c = req("/api/store/clear", {"keys": ["gwy_wall_v1_state"]})
assert c["ok"] and c["removed"] == 1 and c["snapshot"].startswith("pre_clear_"), c
snap = obs / "学习数据/wall_store/backups" / c["snapshot"]
assert snap.exists(), f"Missing snapshot {snap}"
env = json.loads(snap.read_text(encoding="utf-8"))
assert env["schema"] == "gwy_wall_backup_v2" and "gwy_wall_v1_state" in env["sites"]
a2 = req("/api/store/all")
assert "gwy_wall_v1_state" not in a2["keys"], a2
print("Isolated server.py smoke test PASSED (set -> all -> clear -> pre_clear_v2 snapshot -> verified removed)!")
EOF
echo "✅ 全部 SOP 验收门禁通过！"
