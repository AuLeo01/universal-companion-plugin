#!/bin/bash
set -u
set -o pipefail
cd "$(dirname "$0")" || exit 1

NODE_DOWNLOAD_URL='https://nodejs.org/en/download'
MIN_MAJOR=22
MIN_MINOR=13
MIN_PATCH=0

is_compatible() {
  local candidate="$1" version major minor patch
  [ -x "$candidate" ] || return 1
  version=$("$candidate" -p 'process.versions.node' 2>/dev/null) || return 1
  IFS=. read -r major minor patch <<< "$version"
  [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ && "$patch" =~ ^[0-9]+$ ]] || return 1
  (( major > MIN_MAJOR || (major == MIN_MAJOR && minor > MIN_MINOR) || (major == MIN_MAJOR && minor == MIN_MINOR && patch >= MIN_PATCH) ))
}

linux_node_arch() {
  case "$(uname -m)" in
    x86_64) printf 'x64\n' ;;
    aarch64|arm64) printf 'arm64\n' ;;
    armv7l) printf 'armv7l\n' ;;
    *) return 1 ;;
  esac
}

find_verified_downloaded_node() {
  local arch archive filename release expected actual topdir listing parent target candidate
  arch=$(linux_node_arch) || return 1
  command -v curl >/dev/null 2>&1 || return 1
  command -v sha256sum >/dev/null 2>&1 || return 1
  command -v tar >/dev/null 2>&1 || return 1
  [ -d "$HOME/Downloads" ] || return 1

  for archive in "$HOME"/Downloads/node-v*-linux-"$arch".tar.xz; do
    [ -f "$archive" ] || continue
    filename=$(basename "$archive")
    release=${filename#node-}
    release=${release%-linux-*}
    expected=$(curl -fLsS --max-time 30 "https://nodejs.org/dist/$release/SHASUMS256.txt" 2>/dev/null \
      | awk -v file="$filename" '$2 == file { print $1; exit }')
    [[ "$expected" =~ ^[a-fA-F0-9]{64}$ ]] || continue
    actual=$(sha256sum "$archive" | awk '{ print $1 }') || continue
    [ "${actual,,}" = "${expected,,}" ] || {
      printf 'Node.js 壓縮包未通過官方 SHA-256 比對，已略過：%s\n' "$filename" >&2
      continue
    }

    topdir="node-${release}-linux-${arch}"
    listing=$(tar -tJf "$archive" 2>/dev/null) || continue
    if ! printf '%s\n' "$listing" | awk -v prefix="$topdir/" \
      'index($0, prefix) != 1 || $0 ~ /(^|\/)\.\.(\/|$)/ { bad = 1 } END { exit (NR > 0 && !bad ? 0 : 1) }'; then
      printf 'Node.js 壓縮包目錄結構不符預期，已略過：%s\n' "$filename" >&2
      continue
    fi

    parent="$HOME/.local/share/universal-companion-plugin-node"
    mkdir -p "$parent" || return 1
    target=$(mktemp -d "$parent/verified-node.XXXXXX") || return 1
    if ! tar -xJf "$archive" -C "$target" --no-same-owner --no-same-permissions; then
      rm -rf -- "$target"
      continue
    fi
    candidate="$target/$topdir/bin/node"
    if is_compatible "$candidate"; then
      printf '%s\n' "$candidate"
      printf '已驗證 Node.js 官方 SHA-256，並解壓至你的本機使用者資料夾。\n' >&2
      return 0
    fi
    rm -rf -- "$target"
  done
  return 1
}

find_node() {
  local candidate
  local candidates=("$(command -v node 2>/dev/null || true)" /usr/bin/node /usr/local/bin/node /snap/bin/node "$HOME/.local/bin/node")
  for candidate in "${candidates[@]}"; do
    if [ -n "$candidate" ] && is_compatible "$candidate"; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  find_verified_downloaded_node
}

open_download_page() {
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$NODE_DOWNLOAD_URL" >/dev/null 2>&1 || true
  elif command -v gio >/dev/null 2>&1; then
    gio open "$NODE_DOWNLOAD_URL" >/dev/null 2>&1 || true
  else
    echo '此系統沒有自動開啟網頁的工具；請在瀏覽器網址列開啟上方官方網址。'
  fi
}

node_path=''
while [ -z "$node_path" ]; do
  node_path=$(find_node || true)
  [ -n "$node_path" ] && break

  echo
  echo '需要 Node.js 22.13.0 或更新版本。'
  echo "官方下載頁：$NODE_DOWNLOAD_URL"
  echo 'Linux 請依處理器選 Linux Binary（.tar.xz），下載到 Downloads；不用手動解壓。啟動器會從 Node 官方 SHASUMS256.txt 取得預期值、驗證壓縮包後，再解壓到你的本機使用者資料夾。若系統缺少 curl、sha256sum 或 tar，請改用 Linux 發行版圖形化軟體管理器安裝符合版本的 Node.js。'
  open_download_page
  if ! IFS= read -r -p '下載或安裝完成後回到此視窗按 Enter，程式會自動重新檢查；若取消請關閉視窗。' _; then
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
