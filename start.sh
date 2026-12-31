#!/bin/sh
# Linux用の起動。start.cmd と同じことをする。
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if ! command -v node >/dev/null 2>&1; then
  printf '\n  Node.jsが見つかりません。https://nodejs.org/ からインストールして、もう一度実行してください。\n\n'
  exit 1
fi
if [ ! -f "$here/dist/app.js" ]; then
  printf '\n  ビルドがまだです。./update.sh を実行すると、ビルドしてから起動します。\n\n'
  exit 1
fi
exec node --disable-warning=ExperimentalWarning "$here/dist/app.js" "$@"
