import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const root = process.cwd();
const manifestPath = join(root, "android/app/src/main/AndroidManifest.xml");
const manifest = await readFile(manifestPath, "utf8");
const permissions = [
  "android.permission.RECORD_AUDIO",
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
  "android.permission.POST_NOTIFICATIONS"
];
let updated = manifest;
for (const permission of permissions) {
  const declaration = `    <uses-permission android:name="${permission}" />`;
  if (!updated.includes(`android:name="${permission}"`)) {
    updated = updated.replace("<application", declaration + "\n    <application");
  }
}
const service = `        <service
            android:name="com.munyar.radio.RadioForegroundService"
            android:enabled="true"
            android:exported="false"
            android:stopWithTask="false"
            android:foregroundServiceType="microphone|mediaPlayback" />
`;
if (!updated.includes("RadioForegroundService")) {
  updated = updated.replace("</application>", service + "    </application>");
}
await writeFile(manifestPath, updated, "utf8");

const iconSource = join(root, "android-native/res/drawable/ic_radio_notification.xml");
const iconTarget = join(root, "android/app/src/main/res/drawable/ic_radio_notification.xml");
await mkdir(dirname(iconTarget), { recursive: true });
await copyFile(iconSource, iconTarget);

const sourceRoot = join(root, "android-native/java/com/munyar/radio");
const targetRoot = join(root, "android/app/src/main/java/com/munyar/radio");
await mkdir(targetRoot, { recursive: true });
for (const name of ["MainActivity.java", "RadioBackgroundPlugin.java", "RadioForegroundService.java"]) {
  await copyFile(join(sourceRoot, name), join(targetRoot, name));
}
console.log("MUNYAR RADIO Android foreground service installed.");
