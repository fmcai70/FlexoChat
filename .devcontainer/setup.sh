#!/usr/bin/env bash
# Runs once when the codespace is created: install, build, and load demo data.
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci
npm run build
npm run seed:demo || true   # skips itself if demo data is already there
