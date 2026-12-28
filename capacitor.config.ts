import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.munyar.radio",
  appName: "MUNYAR RADIO",
  webDir: "dist",
  android: {
    allowMixedContent: false,
  },
};

export default config;
