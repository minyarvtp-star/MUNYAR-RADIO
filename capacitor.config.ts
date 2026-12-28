import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.munyar.radio",
  appName: "MUNYAR RADIO",
  webDir: "dist",
  server: {
    // The Android shell loads the HTTPS production origin so API, WebSocket,
    // invitation links, and LiveKit signaling keep using the same trusted host.
    url: "https://munyar-radio-db.onrender.com",
    cleartext: false,
    allowNavigation: ["munyar-radio-db.onrender.com"],
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
