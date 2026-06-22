#!/usr/bin/env bash
# claudePets HUD 预览懒人脚本。
#
#   ./tools/preview/preview.sh            渲染 + 打开对照图
#   ./tools/preview/preview.sh --frame 1  渲染动画第二帧
#   ./tools/preview/preview.sh watch       监听源文件，改动即自动重渲染
#
# 配合 macOS 预览.app（打开的图在文件变化时自动刷新），watch 模式下
# 改完 layout.js / sprites.js / font.js 保存，预览窗口就会自动更新。

set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$HERE/out/all.png"

render() { node "$HERE/render.js" "$@"; }

# watch 模式：轮询源文件 mtime，有变化就重渲染
if [[ "${1:-}" == "watch" ]]; then
  shift || true
  render "$@"
  open "$OUT" 2>/dev/null || true
  echo "👀 watching $HERE/*.js — Ctrl-C 退出"
  sig() { for f in "$HERE"/*.js; do stat -f '%m' "$f"; done | tr '\n' ' '; }
  last="$(sig)"
  while true; do
    sleep 1
    now="$(sig)"
    if [[ "$now" != "$last" ]]; then
      last="$now"
      if render "$@"; then echo "↻ $(date '+%H:%M:%S') 重渲染完成"; else echo "✗ 渲染出错，已忽略"; fi
    fi
  done
fi

render "$@"
open "$OUT" 2>/dev/null || echo "（无法自动打开，手动开 $OUT）"
