#!/bin/sh
# Linux用。back.cmd と同じことをする。
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if ! command -v node >/dev/null 2>&1; then
  printf '\n  Node.jsが見つかりません。https://nodejs.org/ からインストールして、もう一度実行してください。\n\n'
  exit 1
fi
# このファイルは、実行中に入れ替わることがある。終わりまでを1つのまとまりにして、先に読み込ませる
{
  node "$here/src/update/start.js" --back || exit 1
  exec "$here/start.sh"
}
