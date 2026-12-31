import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    minify: "terser", // about 2% smaller over the wire than the default; the bundle has a hard limit
    rollupOptions: {
      output: {
        // Keep stable framework/auth code in long-lived cacheable chunks and leave the frequently
        // changing desk implementation in its own asset. This also prevents one 500k+ parse task on
        // first load while preserving the existing single-page runtime.
        manualChunks(id) {
          // The voice desk is always mounted (a tap on the mic must start listening in the same
          // tick), so it loads with the app, but as its own chunk: it changes on a different
          // rhythm from the desk, and the index chunk stays under its size budget.
          if (id.includes("/src/voice/") || id.includes("/src/DeskTalk")) return "voice";
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("@clerk/")) return "clerk";
          if (id.includes("react-dom") || id.includes("/react/")) return "react-vendor";
          if (id.includes("lucide-react")) return "icons";
          return undefined;
        },
      },
    },
  },
});
