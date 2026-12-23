#!/bin/sh
# Starts TechVis on this computer (macOS or Linux). In Terminal, in this folder:  sh start-techvis.sh
# Anything after the name is passed to the server, for example:  sh start-techvis.sh --auth=accounts
# Another port, if 8790 is taken:  PORT=8791 sh start-techvis.sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "TechVis needs Node.js 20 or newer, which is free. Install the LTS version from https://nodejs.org, then run this again."
  exit 1
fi
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 20 ]; then
  echo "This computer has Node.js $major. TechVis needs Node.js 20 or newer: install the LTS version from https://nodejs.org."
  exit 1
fi
if [ ! -d server/node_modules ]; then
  echo "First run: fetching the server's optional parts. This happens once and takes a minute."
  (cd server && npm install --omit=dev --no-audit --no-fund --loglevel=error) ||
    echo "Some optional parts did not install. TechVis still runs; the remote viewport and server stills need them."
fi
PORT=${PORT:-8790}; export PORT
URL=http://127.0.0.1:$PORT/
echo
echo "  TechVis is starting at $URL"
echo "  Only this computer can open it. Your projects are kept in the server/data folder here."
echo "  Keep this window open while you use TechVis. Press Ctrl+C to stop."
echo
[ -n "$TV_NO_BROWSER" ] || (
  sleep 2
  if [ "$(uname)" = Darwin ]; then open "$URL"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL"; fi
) >/dev/null 2>&1 &
exec node server/server.mjs "$@"
