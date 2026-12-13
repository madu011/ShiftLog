import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.madhuranga.shiftlog",
  appName: "ShiftLog",
  webDir: "dist",
  android: {
    backgroundColor: "#090a0f",
    allowMixedContent: false
  },
  plugins: {
    StatusBar: {
      // Use edge-to-edge consistently; the app applies a measured top inset
      // and a fixed opaque guard so content never scrolls beneath system icons.
      overlaysWebView: true,
      backgroundColor: "#090a0f",
      style: "DARK"
    }
  }
};

export default config;
