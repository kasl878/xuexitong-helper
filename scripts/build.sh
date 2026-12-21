#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! cmp -s vendor/ocs.user.js app/src/main/assets/ocs.user.js; then
  echo "[build] syncing vendor/ocs.user.js -> app/src/main/assets/"
  cp vendor/ocs.user.js app/src/main/assets/ocs.user.js
fi
if ! cmp -s vendor/ocs.meta.js app/src/main/assets/ocs.meta.js; then
  cp vendor/ocs.meta.js app/src/main/assets/ocs.meta.js
fi
if ! cmp -s vendor/LICENSE.ocsjs app/src/main/assets/LICENSE.ocsjs; then
  cp vendor/LICENSE.ocsjs app/src/main/assets/LICENSE.ocsjs
fi

if [ -n "${GRADLE:-}" ]; then
  GRADLE_CMD="$GRADLE"
elif [ -x "$ROOT/gradlew" ]; then
  GRADLE_CMD="$ROOT/gradlew"
elif command -v gradle >/dev/null 2>&1; then
  GRADLE_CMD="$(command -v gradle)"
else
  echo "[build] ERROR: Gradle not found. Set GRADLE=/path/to/gradle or use the Gradle wrapper." >&2
  exit 1
fi

if [ -z "${ANDROID_HOME:-}" ] && [ -z "${ANDROID_SDK_ROOT:-}" ] && [ ! -f local.properties ]; then
  echo "[build] ERROR: set ANDROID_HOME (or ANDROID_SDK_ROOT), or create local.properties with sdk.dir=..." >&2
  exit 1
fi

KEYTOOL="${JAVA_HOME:+$JAVA_HOME/bin/}keytool"
KEYSTORE="$ROOT/keystore/xuexitong-helper.jks"
KEYSTORE_PASSWORD="${XUEXITONG_KEYSTORE_PASSWORD:-xuexitong-helper-demo}"
KEY_PASSWORD="${XUEXITONG_KEY_PASSWORD:-$KEYSTORE_PASSWORD}"
KEY_ALIAS="${XUEXITONG_KEY_ALIAS:-xuexitong-helper}"

if [ ! -f "$KEYSTORE" ]; then
  mkdir -p keystore
  "$KEYTOOL" -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass "$KEYSTORE_PASSWORD" -keypass "$KEY_PASSWORD" \
    -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Xuexitong Helper, OU=Local, O=Xuexitong Helper, L=Local, S=Local, C=CN"
fi

"$GRADLE_CMD" --no-daemon assembleRelease

mkdir -p dist
SRC_APK="$(find app/build/outputs/apk/release -maxdepth 1 -name '*.apk' | head -1)"
if [ -z "$SRC_APK" ]; then
  echo "[build] ERROR: release APK not found" >&2
  exit 1
fi
cp -f "$SRC_APK" dist/xuexitong-helper.apk

echo "[build] built: dist/xuexitong-helper.apk ($(stat -c%s dist/xuexitong-helper.apk) bytes)"
