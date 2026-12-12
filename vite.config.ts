import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "/ShiftLog/",
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["icon.svg"],
      manifest: {
        name: "ShiftLog — Work Time Tracker",
        short_name: "ShiftLog",
        description: "Track work days, shifts, branches and hours.",
        theme_color: "#090a0f",
        background_color: "#090a0f",
        display: "standalone",
        orientation: "portrait",
        start_url: "/ShiftLog/",
        scope: "/ShiftLog/",
        icons: [{ src: "/ShiftLog/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }]
      },
      workbox: { navigateFallback: "/ShiftLog/index.html", cleanupOutdatedCaches: true, clientsClaim: true, skipWaiting: true }
    })
  ]
});