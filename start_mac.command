#!/bin/bash
# Double-click: opens Call Audit (Next.js) in your browser. Close this window to stop it.
# Add --lan to let colleagues on the office network open it: ./start_mac.command --lan
cd "$(dirname "$0")"
if ! command -v npm >/dev/null; then
  echo "Node.js не найден. Установите его с https://nodejs.org (версия LTS)."; read -r; exit 1
fi
if [ ! -d node_modules ]; then echo "Первый запуск: установка, подождите..."; npm install --no-audit --no-fund || exit 1; fi
if [ ! -d .next ] || [ -n "$(find app components lib -newer .next/BUILD_ID 2>/dev/null | head -1)" ]; then
  npm run build || exit 1
fi
(sleep 3; open http://localhost:8080) &
if [ "$1" = "--lan" ]; then npm run start:lan; else npm start; fi
