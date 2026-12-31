#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

export JAVA_HOME="${JAVA_HOME:-/home/ilarra/.local/share/mise/installs/java/temurin-17}"
export ANDROID_HOME="${ANDROID_HOME:-/home/ilarra/Android/Sdk}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"

KEYSTORE_PATH="${KEYSTORE_PATH:-/home/ilarra/.config/xake-twa/upload.keystore}"
KEY_ALIAS="${KEY_ALIAS:-xake-upload}"
KEYSTORE_ENV="${KEYSTORE_ENV:-/home/ilarra/.config/xake-twa/keystore.env}"

if [[ -z "${BUBBLEWRAP_KEYSTORE_PASSWORD:-}" || -z "${BUBBLEWRAP_KEY_PASSWORD:-}" ]]; then
  if [[ -f "$KEYSTORE_ENV" ]]; then
    # shellcheck disable=SC1090
    source "$KEYSTORE_ENV"
  fi
fi

if [[ -z "${BUBBLEWRAP_KEYSTORE_PASSWORD:-}" || -z "${BUBBLEWRAP_KEY_PASSWORD:-}" ]]; then
  echo "Missing BUBBLEWRAP_KEYSTORE_PASSWORD or BUBBLEWRAP_KEY_PASSWORD (and no $KEYSTORE_ENV found)." >&2
  exit 1
fi

if [[ ! -f "$KEYSTORE_PATH" ]]; then
  echo "Keystore not found: $KEYSTORE_PATH" >&2
  exit 1
fi

BUILD_TOOLS_DIR=""
if [[ -d "$ANDROID_HOME/build-tools" ]]; then
  while IFS= read -r candidate; do
    if [[ -x "$candidate/zipalign" && -x "$candidate/apksigner" ]]; then
      BUILD_TOOLS_DIR="$candidate"
      break
    fi
  done < <(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -Vr)
fi

if [[ -z "$BUILD_TOOLS_DIR" ]]; then
  echo "Could not find Android build-tools with zipalign and apksigner under $ANDROID_HOME/build-tools" >&2
  exit 1
fi

ZIPALIGN="$BUILD_TOOLS_DIR/zipalign"
APKSIGNER="$BUILD_TOOLS_DIR/apksigner"
JARSIGNER="$JAVA_HOME/bin/jarsigner"

echo "Using JAVA_HOME=$JAVA_HOME"
echo "Using ANDROID_HOME=$ANDROID_HOME"
echo "Using build-tools=$BUILD_TOOLS_DIR"

./gradlew assembleRelease bundleRelease

APK_IN="app/build/outputs/apk/release/app-release-unsigned.apk"
AAB_IN="app/build/outputs/bundle/release/app-release.aab"
APK_OUT="app-release-signed.apk"
AAB_OUT="app-release-bundle.aab"

TMP_ALIGNED="$(mktemp --tmpdir="$SCRIPT_DIR" app-release-aligned.XXXXXX.apk)"
cleanup() {
  rm -f "$TMP_ALIGNED"
}
trap cleanup EXIT

if "$ZIPALIGN" -c -p 4 "$APK_IN" >/dev/null 2>&1; then
  cp "$APK_IN" "$TMP_ALIGNED"
else
  "$ZIPALIGN" -f -p 4 "$APK_IN" "$TMP_ALIGNED"
fi

rm -f "$APK_OUT" "$AAB_OUT" "${APK_OUT}.idsig"

"$APKSIGNER" sign \
  --ks "$KEYSTORE_PATH" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:BUBBLEWRAP_KEYSTORE_PASSWORD \
  --key-pass env:BUBBLEWRAP_KEY_PASSWORD \
  --out "$APK_OUT" \
  "$TMP_ALIGNED"

"$JARSIGNER" \
  -sigalg SHA256withRSA \
  -digestalg SHA-256 \
  -keystore "$KEYSTORE_PATH" \
  -storepass:env BUBBLEWRAP_KEYSTORE_PASSWORD \
  -keypass:env BUBBLEWRAP_KEY_PASSWORD \
  -signedjar "$AAB_OUT" \
  "$AAB_IN" \
  "$KEY_ALIAS" >/dev/null

echo "Built and signed: $SCRIPT_DIR/$APK_OUT"
echo "Built and signed: $SCRIPT_DIR/$AAB_OUT"
