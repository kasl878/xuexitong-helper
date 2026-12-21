#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NODE_BIN="${NODE:-}"
if [ -z "$NODE_BIN" ]; then
  if command -v node >/dev/null 2>&1; then
    NODE_BIN="$(command -v node)"
  else
    echo "[test] ERROR: node not found" >&2
    exit 1
  fi
fi

"$NODE_BIN" tests/test.mjs

APK="dist/xuexitong-helper.apk"
if [ -f "$APK" ]; then
  echo "[test] checking $APK"
  unzip -p "$APK" META-INF/xposed/scope.list | grep -qx com.chaoxing.mobile
  unzip -p "$APK" META-INF/xposed/java_init.list | grep -qi 'Entry\|Module'
  unzip -p "$APK" assets/ocs.user.js | wc -c | awk '{exit !($1>800000)}'
  apksigner verify "$APK"
  echo "[test] APK checks passed"
else
  echo "[test] $APK not present, skipping APK checks"
fi
