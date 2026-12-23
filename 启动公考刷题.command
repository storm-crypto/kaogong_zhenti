#!/bin/bash
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${GWY_PORT:-8791}"
URL="http://127.0.0.1:${PORT}/index.html"

if curl -s "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
  echo "✅ 公考本地落盘服务已在端口 ${PORT} 运行，直接打开浏览器..."
  open "$URL"
  exit 0
fi

echo "🚀 正在启动公考刷题本地自动落盘服务 (${URL})..."
cd "$DIR"
(sleep 1 && open "$URL") &
exec /usr/bin/python3 "$DIR/server.py"
