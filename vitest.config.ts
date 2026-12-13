import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const webNodeModules = path.resolve(rootDir, "apps/web/node_modules");
const processingNodeModules = path.resolve(rootDir, "packages/processing/node_modules");

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    testTimeout: 60000,
    hookTimeout: 60000,
    server: {
      deps: {
        inline: [/@angkorgate\//],
      },
    },
  },
  resolve: {
    alias: [
      { find: "@ekasaar/config", replacement: path.resolve(rootDir, "packages/config/src/index.ts") },
      { find: "@ekasaar/shared", replacement: path.resolve(rootDir, "packages/shared/src/index.ts") },
      {
        find: "@ekasaar/validation",
        replacement: path.resolve(rootDir, "packages/validation/src/index.ts"),
      },
      {
        find: "@ekasaar/database",
        replacement: path.resolve(rootDir, "packages/database/src/index.ts"),
      },
      {
        find: "@ekasaar/storage",
        replacement: path.resolve(rootDir, "packages/storage/src/index.ts"),
      },
      {
        find: "@ekasaar/processing",
        replacement: path.resolve(rootDir, "packages/processing/src/index.ts"),
      },
      {
        find: /^@angkorgate\/nextjs\/server$/,
        replacement: path.resolve(webNodeModules, "@angkorgate/nextjs/dist/server.js"),
      },
      {
        find: /^@angkorgate\/nextjs$/,
        replacement: path.resolve(webNodeModules, "@angkorgate/nextjs/dist/index.js"),
      },
      {
        find: /^@angkorgate\/sdk$/,
        replacement: path.resolve(webNodeModules, "@angkorgate/sdk"),
      },
      {
        find: /^next\/navigation$/,
        replacement: path.resolve(webNodeModules, "next/navigation.js"),
      },
      {
        find: /^next\/headers$/,
        replacement: path.resolve(webNodeModules, "next/headers.js"),
      },
      {
        find: /^next\/server$/,
        replacement: path.resolve(webNodeModules, "next/server.js"),
      },
      { find: /^jszip$/, replacement: path.resolve(processingNodeModules, "jszip") },
      { find: /^pdf-lib$/, replacement: path.resolve(processingNodeModules, "pdf-lib") },
      { find: /^sharp$/, replacement: path.resolve(processingNodeModules, "sharp") },
      { find: /^docx$/, replacement: path.resolve(processingNodeModules, "docx") },
      { find: "@", replacement: path.resolve(rootDir, "apps/web") },
    ],
  },
});
