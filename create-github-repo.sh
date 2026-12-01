#!/usr/bin/env bash
set -euo pipefail
REPO_NAME="${1:-bicol-network-monitoring-dashboard}"
if ! command -v gh >/dev/null 2>&1; then
  echo "GitHub CLI (gh) is required. Install it and run: gh auth login" >&2
  exit 1
fi
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git init -b main
fi
git add .
if ! git diff --cached --quiet; then
  git commit -m "Initial Bicol Network Monitoring dashboard"
fi
gh repo create "$REPO_NAME" --private --source=. --remote=origin --push
