import type { NextConfig } from "next";
import { readdirSync } from "node:fs";
import path from "node:path";

// Next 15's post-trace matcher joins globs with native Windows separators.
// Its wildcard paths can miss dotfiles there, so also exclude the exact names
// of local configuration/database files. Only filenames are read, never values.
const exactLocalStateFiles = [".", "./prisma"].flatMap((folder) =>
  readdirSync(path.resolve(__dirname, folder), { withFileTypes: true })
    .filter((entry) => /^\.env(?:\.|$)/i.test(entry.name) || /\.db(?:-(?:wal|shm|journal))?$/i.test(entry.name))
    .map((entry) => `${folder}/${entry.name}`),
);

const nextConfig: NextConfig = {
  // Local credentials, SQLite data and authenticated browser profiles are runtime
  // state, never server bundle dependencies. Supply configuration at runtime.
  outputFileTracingExcludes: {
    "*": [
      ...exactLocalStateFiles,
      "./**/.env",
      "./**/.env.*",
      "./**/*.db",
      "./**/*.db-*",
      "./sidecars/**/.profiles/**/*",
      "./prisma/backups/**/*",
    ],
  },
  webpack(config) {
    const ignored=config.watchOptions?.ignored;
    config.watchOptions={...config.watchOptions,ignored:ignored instanceof RegExp?new RegExp(`${ignored.source}|[\\\\/]prisma[\\\\/]backups[\\\\/]|[\\\\/]prisma[\\\\/][^/\\\\]+\\.db|[\\\\/]docs[\\\\/]benchmark-v07[\\\\/]`,ignored.flags):[...(Array.isArray(ignored)?ignored:typeof ignored==="string"?[ignored]:[]),"**/prisma/backups/**","**/prisma/*.db*","**/docs/benchmark-v07/**"]};
    return config;
  },
  outputFileTracingIncludes: {
    "/api/imports/responses": ["./src/lib/imports/table-worker.cjs", "./node_modules/xlsx/**/*", "./node_modules/papaparse/**/*"],
    "/api/projects/*/public-signals/import*": ["./src/lib/imports/table-worker.cjs", "./node_modules/xlsx/**/*", "./node_modules/papaparse/**/*"],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
};

export default nextConfig;
