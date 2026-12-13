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
      // Keep the WebView below the status bar where Android allows it.
      // On Android 15+ the fixed web guard paints an opaque strip behind system icons.
      overlaysWebView: false,
      backgroundColor: "#090a0f",
      style: "DARK"
    }
  }
};

export default config;
