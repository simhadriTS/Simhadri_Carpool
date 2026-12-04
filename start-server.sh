#!/bin/sh
cd "$(dirname "$0")"
command -v node >/dev/null 2>&1 || { echo "Node.js is not installed. Please install Node.js LTS."; exit 1; }
exec node server.js --port 8080 "$@"
