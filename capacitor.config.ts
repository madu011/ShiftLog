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
      // Use edge-to-edge consistently; the web app applies the status-bar inset.
      overlaysWebView: true,
      style: "DARK"
    }
  }
};

export default config;
