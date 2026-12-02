#!/usr/bin/env bash
set -euo pipefail

# Prevent .next corruption from concurrent writers:
# running `next build` while `next dev` is active can break local module resolution.
if lsof -tiTCP:3000 -sTCP:LISTEN >/dev/null 2>&1; then
  echo ""
  echo "Build blocked: a dev server is running on port 3000."
  echo "Stop dev first, then run build."
  echo "Recommended flow:"
  echo "  1) stop dev terminal (Ctrl+C)"
  echo "  2) npm run build:clean"
  echo ""
  exit 1
fi
