import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.munyar.radio",
  appName: "MUNYAR RADIO",
  webDir: "dist",
  bundledWebRuntime: false,
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    StatusBar: { overlaysWebView: false, backgroundColor: "#07111d", style: "DARK" },
    SplashScreen: { launchShowDuration: 1200, backgroundColor: "#07111d", showSpinner: false },
  },
};

export default config;
