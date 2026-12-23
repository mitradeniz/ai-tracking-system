#!/bin/sh
# Builds the app for your own phone and signs it with your key: ./release.sh <your key file>
# The signing tool asks for the key's password itself: it is in no file, no command and no Gradle setting.
# How to make the key: README.md, "On your own phone".
set -eu

stop() { echo "$1" >&2; exit 1; }

[ $# -eq 1 ] || stop "Say which key signs the app: ./release.sh <your key file>   (README.md, \"On your own phone\")"
[ -f "$1" ] || stop "There is no key file $1. How to make one: README.md, \"On your own phone\"."
key="$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")"
cd "$(dirname "$0")"
repo="$(cd .. && pwd -P)"
case "$key" in
  "$repo"/*) stop "The key is inside the repository, which is public. Move it out first." ;;
esac

# The signing tool takes the Java that it finds first.
[ -z "${JAVA_HOME:-}" ] || PATH="$JAVA_HOME/bin:$PATH"
sdk="${ANDROID_HOME:-$(sed -n 's/^sdk\.dir=//p' local.properties 2>/dev/null || true)}"
[ -d "$sdk/build-tools" ] || stop "Set ANDROID_HOME to the Android SDK (on a Mac: ~/Library/Android/sdk)."
tools="$sdk/build-tools/$(ls "$sdk/build-tools" | sort -V | tail -n 1)"

# The SDK's signing tool; without the option Java 24 and newer warn about its library.
apksigner() { java --enable-native-access=ALL-UNNAMED -jar "$tools/lib/apksigner.jar" "$@"; }

out=androidApp/build/outputs/apk/release
plain="$out/androidApp-release-unsigned.apk"
signed="$out/androidApp-release.apk"
rm -f "$plain" "$signed" "$signed.idsig"
./gradlew :androidApp:assembleRelease

# Looked at in the finished file, before it gets a signature.
about="$("$tools/aapt2" dump badging "$plain")"
parts="$("$tools/aapt2" dump xmltree --file AndroidManifest.xml "$plain")"
case "$about" in *application-debuggable*) stop "Not signed: this build can be debugged." ;; esac
case "$parts" in *ExampleActivity* | *EyeGalleryActivity*) stop "Not signed: the trial screens are in this build." ;; esac
code="$(mktemp)"
trap 'rm -f "$code"' EXIT
unzip -p "$plain" 'classes*.dex' > "$code"
if LC_ALL=C grep -qE 'ExampleActivity|EyeGalleryActivity' "$code"; then stop "Not signed: the trial screens are in this build."; fi

echo
echo "The password of $key:"
apksigner sign --ks "$key" --v4-signing-enabled false --out "$signed" "$plain" || stop "Not signed. Was the password right?"
who="$(apksigner verify --print-certs "$signed")"
case "$who" in
  *"CN=Android Debug"*) rm -f "$signed"; stop "That is Android's debug key, whose password everybody knows. Make your own: README.md." ;;
esac

echo
echo "Signed, cannot be debugged, no trial screens in it."
echo "$who" | grep "SHA-256 digest" | grep -i certificate
echo "Next: adb install -r $(pwd -P)/$signed"
