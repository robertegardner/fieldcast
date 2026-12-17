#!/usr/bin/env bash
set -euo pipefail

# Build release-signed Google Play App Bundles (.aab) and release APKs
# for both FieldCast Mobile/Tablet/Chromebook (:app) and FieldCast TV (:tv-display).
#
# Usage:
#   ./android/build-play-bundles.sh
#   ./android/build-play-bundles.sh --init-keystore ~/fieldcast-keys/fieldcast-upload-keystore.jks
#   ./android/build-play-bundles.sh -PplayAppId=io.rg2.fieldcast -PplayTvAppId=io.rg2.fieldcast.tv

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"
DIST_DIR="$ROOT_DIR/dist"
PROPS_FILE="$ANDROID_DIR/keystore.properties"

EXTRA_GRADLE_ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --init-keystore)
      TARGET_KS="${2:-$HOME/fieldcast-keys/fieldcast-upload-keystore.jks}"
      shift 2
      mkdir -p "$(dirname "$TARGET_KS")"
      chmod 700 "$(dirname "$TARGET_KS")"
      if [[ ! -f "$TARGET_KS" ]]; then
        PASS="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
        keytool -genkeypair -v \
          -keystore "$TARGET_KS" \
          -storetype PKCS12 \
          -keyalg RSA -keysize 2048 -validity 10000 \
          -alias fieldcast-upload \
          -storepass "$PASS" -keypass "$PASS" \
          -dname "CN=FieldCast Release Upload, OU=FieldCast, O=FieldCast, C=US"
        chmod 600 "$TARGET_KS"
        cat > "$PROPS_FILE" <<EOF
storeFile=$TARGET_KS
storePassword=$PASS
keyAlias=fieldcast-upload
keyPassword=$PASS
EOF
        chmod 600 "$PROPS_FILE"
        echo "Created new upload keystore at $TARGET_KS and wired $PROPS_FILE"
      else
        echo "Keystore already exists at $TARGET_KS"
      fi
      ;;
    *)
      EXTRA_GRADLE_ARGS+=("$1")
      shift
      ;;
  esac
done

if [[ ! -f "$PROPS_FILE" && -z "${FIELDCAST_KEYSTORE_PATH:-}" ]]; then
  echo "ERROR: $PROPS_FILE not found and FIELDCAST_KEYSTORE_PATH is not set."
  echo "Run with --init-keystore to generate a persistent Play Store upload keystore first."
  exit 1
fi

VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"
echo "Building Play Console signed bundles for FieldCast v$VERSION..."

gradle -p "$ANDROID_DIR" :app:bundleRelease :tv-display:bundleRelease :app:assembleRelease :tv-display:assembleRelease "${EXTRA_GRADLE_ARGS[@]}"

mkdir -p "$DIST_DIR"
APP_AAB="$DIST_DIR/fieldcast-app-v${VERSION}.aab"
TV_AAB="$DIST_DIR/fieldcast-tv-v${VERSION}.aab"
APP_APK="$DIST_DIR/fieldcast-chromebook-v${VERSION}.apk"
TV_APK="$DIST_DIR/fieldcast-tv-v${VERSION}.apk"

cp "$ANDROID_DIR/app/build/outputs/bundle/release/app-release.aab" "$APP_AAB"
cp "$ANDROID_DIR/tv-display/build/outputs/bundle/release/tv-display-release.aab" "$TV_AAB"
cp "$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk" "$APP_APK"
cp "$ANDROID_DIR/tv-display/build/outputs/apk/release/tv-display-release.apk" "$TV_APK"

echo ""
echo "Verifying Play Store release signatures..."
for BUNDLE in "$APP_AAB" "$TV_AAB"; do
  OUT="$(jarsigner -verify -verbose -certs "$BUNDLE" 2>&1)"
  if echo "$OUT" | grep -q "CN=Android Debug"; then
    echo "ERROR: $BUNDLE is debug-signed! Play Console will reject it."
    exit 1
  fi
  if ! echo "$OUT" | grep -q "jar verified"; then
    echo "ERROR: Signature verification failed for $BUNDLE"
    exit 1
  fi
  echo "  ✓ Verified release signature: $(basename "$BUNDLE") ($(du -h "$BUNDLE" | cut -f1))"
done

echo ""
echo "Ready for Google Play Console Internal Testing:"
ls -lh "$APP_AAB" "$TV_AAB" "$APP_APK" "$TV_APK"
