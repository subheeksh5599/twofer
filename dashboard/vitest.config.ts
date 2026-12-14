import path from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "src"), "@twofer/sdk": path.resolve(__dirname, "../sdk/src/index.ts") },
    dedupe: ["viem"],
  },
  test: { environment: "node" },
})
