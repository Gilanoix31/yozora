#!/data/user/0/ai.antigem/files/usr/bin/bash
# Build Yozora into a signed APK, on-device, no Gradle.
set -e
cd "$(dirname "$0")"

SDK="${ANDROID_JAR:-$HOME/android-sdk/platforms/android-35/android.jar}"
OUT="Yozora.apk"
LT_JAR="lib/libtorrent4j-2.1.0-39.jar"
LT_ARM="lib/libtorrent4j-android-arm-2.1.0-39.jar"
LT_ARM64="lib/libtorrent4j-android-arm64-2.1.0-39.jar"
LT_X86="lib/libtorrent4j-android-x86-2.1.0-39.jar"
LT_X86_64="lib/libtorrent4j-android-x86_64-2.1.0-39.jar"

if [ ! -f "$SDK" ]; then
  echo "missing android.jar at $SDK"
  exit 1
fi

echo "== clean"
rm -rf build
mkdir -p build/gen build/classes build/kotlin-classes build/dex build/jni/armeabi-v7a build/jni/arm64-v8a build/jni/x86 build/jni/x86_64

echo "== icon"
[ -f res/mipmap-xxhdpi/ic_launcher.png ] || java -Djava.awt.headless=true tools/Icon.java

echo "== resources"
aapt package -f -m -J build/gen -M AndroidManifest.xml -S res -I "$SDK" -A assets

echo "== compile Kotlin"
KOTLINC="/data/user/0/ai.antigem/files/usr/tmp/opencode/kotlinc/kotlinc/lib"
mkdir -p build/stub-classes
CP_KOTLIN="$SDK:lib/kotlin-stdlib.jar:lib/rxjava.jar:lib/okhttp.jar:lib/okio.jar:lib/jsoup.jar:lib/serialization-core.jar:lib/serialization-json.jar:lib/serialization-json-okio.jar:build/stub-classes"
java -Xmx900m -cp "$KOTLINC/kotlin-compiler.jar" -no-stdlib -nowarn -classpath "$CP_KOTLIN" -d build/kotlin-classes src-kotlin 2>&1 | tail -1

echo "== javac"
find src build/gen -name '*.java' > build/sources.txt
javac --release 8 -nowarn -encoding UTF-8 -d build/classes -cp "$SDK:build/kotlin-classes:$LT_JAR" @build/sources.txt

echo "== dex"
find build/classes -name '*.class' > build/classes.txt
echo "$LT_JAR" >> build/classes.txt
d8 --min-api 24 --lib "$SDK" --output build/dex @build/classes.txt

echo "== native libraries"
unzip -p "$LT_ARM" lib/armeabi-v7a/libtorrent4j.so > build/jni/armeabi-v7a/libtorrent4j.so
unzip -p "$LT_ARM64" lib/arm64-v8a/libtorrent4j.so > build/jni/arm64-v8a/libtorrent4j.so
unzip -p "$LT_X86" lib/x86/libtorrent4j.so > build/jni/x86/libtorrent4j.so
unzip -p "$LT_X86_64" lib/x86_64/libtorrent4j.so > build/jni/x86_64/libtorrent4j.so

echo "== package"
aapt package -f -M AndroidManifest.xml -S res -I "$SDK" -A assets -F build/app.unsigned.apk
( cd build/dex && for f in classes*.dex; do aapt add ../app.unsigned.apk "$f" >/dev/null; done )
( cd build/jni && for abi in armeabi-v7a arm64-v8a x86 x86_64; do aapt add ../app.unsigned.apk "$abi/libtorrent4j.so" >/dev/null; done )

echo "== align + sign"
zipalign -f 4 build/app.unsigned.apk build/app.aligned.apk
if [ ! -f debug.keystore ]; then
  keytool -genkeypair -keystore debug.keystore -alias yozora -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass android -keypass android \
    -dname "CN=Yozora, O=Yozora, C=US" >/dev/null 2>&1
fi
apksigner sign --ks debug.keystore --ks-pass pass:android --key-pass pass:android \
  --out "$OUT" build/app.aligned.apk

apksigner verify --print-certs "$OUT" | head -4
ls -lh "$OUT"
echo "done: $(pwd)/$OUT"