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
      overlaysWebView: false,
      style: "DARK",
      backgroundColor: "#090a0f"
    }
  }
};

export default config;
