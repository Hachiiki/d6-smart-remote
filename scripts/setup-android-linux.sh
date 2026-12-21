#!/usr/bin/env bash
#
# Installs a command-line Android build toolchain on a Linux machine
# (no Android Studio required): JDK 17, Android SDK cmdline-tools,
# platform 36 and build-tools 36.0.0, and Gradle 8.14.4.
#
# Override locations with ANDROID_HOME and GRADLE_DIR, e.g.
#   ANDROID_HOME="$HOME/android-sdk" GRADLE_DIR="$HOME/gradle" ./scripts/setup-android-linux.sh
#
# Then build the APK:
#   cd android-tv
#   $GRADLE_DIR/gradle-8.14.4/bin/gradle assembleDebug    # or ./gradlew, which downloads Gradle itself
set -euo pipefail

SDK_DIR="${ANDROID_HOME:-$HOME/android-sdk}"
GRADLE_DIR="${GRADLE_DIR:-$HOME/gradle}"
SDKMANAGER="$SDK_DIR/cmdline-tools/latest/bin/sdkmanager"
GRADLE_VERSION="8.14.4"

mkdir -p "$SDK_DIR" "$GRADLE_DIR"

if ! command -v java >/dev/null 2>&1 || ! java -version 2>&1 | grep -q 'version "17'; then
  echo "JDK 17 is required. Install Temurin 17 first: https://adoptium.net/temurin/releases/?version=17"
  exit 1
fi

if [ ! -x "$SDKMANAGER" ]; then
  echo "[1/3] Downloading Android command-line tools..."
  curl -fL --retry 3 -o "$SDK_DIR/cmdline-tools.zip" \
    "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"
  rm -rf "$SDK_DIR/cmdline-tools" "$SDK_DIR/cmdline-tools-unpack"
  mkdir -p "$SDK_DIR/cmdline-tools-unpack"
  unzip -q "$SDK_DIR/cmdline-tools.zip" -d "$SDK_DIR/cmdline-tools-unpack"
  mv "$SDK_DIR/cmdline-tools-unpack/cmdline-tools" "$SDK_DIR/cmdline-tools"
  rm -rf "$SDK_DIR/cmdline-tools-unpack" "$SDK_DIR/cmdline-tools.zip"
else
  echo "[1/3] Command-line tools already present."
fi

echo "[2/3] Accepting licenses and installing SDK packages..."
export ANDROID_HOME="$SDK_DIR"
export ANDROID_SDK_ROOT="$SDK_DIR"
yes | "$SDKMANAGER" --licenses >/dev/null 2>&1 || true
"$SDKMANAGER" "platform-tools" "platforms;android-36" "build-tools;36.0.0" >/dev/null

if [ ! -x "$GRADLE_DIR/gradle-$GRADLE_VERSION/bin/gradle" ]; then
  echo "[3/3] Downloading Gradle $GRADLE_VERSION..."
  curl -fL --retry 3 -o "$GRADLE_DIR/gradle.zip" \
    "https://services.gradle.org/distributions/gradle-$GRADLE_VERSION-bin.zip"
  unzip -q "$GRADLE_DIR/gradle.zip" -d "$GRADLE_DIR"
  rm -f "$GRADLE_DIR/gradle.zip"
else
  echo "[3/3] Gradle $GRADLE_VERSION already present."
fi

echo "Ready. Versions:"
"$GRADLE_DIR/gradle-$GRADLE_VERSION/bin/gradle" --version | head -8
java -version 2>&1 | head -2
echo "ANDROID_SDK_READY"
