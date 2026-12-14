import path from "node:path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  base: "/dashboard/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(__dirname, "src"), "@twofer/sdk": path.resolve(__dirname, "../sdk/src/index.ts") },
    // the SDK lives outside this package; make both resolve the console's copy of viem
    dedupe: ["viem"],
  },
  server: { fs: { allow: [".."] } },
  build: { outDir: "dist", emptyOutDir: true },
})
