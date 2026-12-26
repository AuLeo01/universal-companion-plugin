#!/bin/bash
set -u
cd "$(dirname "$0")" || exit 1

NODE_DOWNLOAD_URL='https://nodejs.org/en/download'
MIN_MAJOR=22
MIN_MINOR=13
MIN_PATCH=0

confirm_signature() {
  local candidate="$1" authority answer
  authority=$(/usr/bin/codesign -dvv "$candidate" 2>&1 | /usr/bin/grep '^Authority=' | /usr/bin/head -1 || true)
  if /usr/bin/codesign --verify --strict "$candidate" >/dev/null 2>&1 && printf '%s' "$authority" | /usr/bin/grep -Eq '^Authority=Developer ID Application: Node\.js Foundation \([A-Z0-9]{10}\)$'; then
    return 0
  fi
  echo "警告：無法確認此 Node.js 執行檔的發布者簽章（$authority）：$candidate" >&2
  printf '若不是你從 nodejs.org 官方安裝的，請輸入 N 並改裝官方版；仍要使用請輸入 Y：' >&2
  IFS= read -r answer < /dev/tty || return 1
  case "$answer" in [Yy]*) return 0 ;; *) return 1 ;; esac
}

is_compatible() {
  local candidate="$1" version major minor patch
  [ -x "$candidate" ] || return 1
  confirm_signature "$candidate" || return 1
  version=$("$candidate" -p 'process.versions.node' 2>/dev/null) || return 1
  IFS=. read -r major minor patch <<< "$version"
  [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ && "$patch" =~ ^[0-9]+$ ]] || return 1
  (( major > MIN_MAJOR || (major == MIN_MAJOR && minor > MIN_MINOR) || (major == MIN_MAJOR && minor == MIN_MINOR && patch >= MIN_PATCH) ))
}

find_node() {
  local candidate
  local candidates=("$(command -v node 2>/dev/null || true)" /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.local/bin/node")
  for candidate in "${candidates[@]}"; do
    if [ -n "$candidate" ] && is_compatible "$candidate"; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

node_path=''
while [ -z "$node_path" ]; do
  node_path=$(find_node || true)
  [ -n "$node_path" ] && break

  echo
  echo '需要 Node.js 22.13.0 或更新版本。'
  echo "官方下載頁：$NODE_DOWNLOAD_URL"
  echo '即將開啟 Node.js 官方下載頁。請選 macOS Installer（.pkg），依照安裝畫面完成安裝。'
  open "$NODE_DOWNLOAD_URL" >/dev/null 2>&1 || echo '無法自動開啟瀏覽器，請複製上方官方網址到瀏覽器。'
  if ! IFS= read -r -p '安裝完成後回到此視窗按 Enter，程式會自動重新檢查；若取消安裝請關閉視窗。' _; then
    exit 1
  fi
done

echo "使用 Node.js：$("$node_path" -p 'process.versions.node')"
"$node_path" "scripts/first-run.mjs"
result=$?
echo
if [ "$result" -eq 0 ]; then
  echo '流程完成（安裝或本地示範宿主）。按 Enter 關閉視窗。'
else
  echo '流程未完成。請記下第一個錯誤，依照 INSTALL-ME-FIRST_zh-TW.md 處理。按 Enter 關閉視窗。'
fi
IFS= read -r _
exit "$result"
