import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite ships a wasm/fs bundle that must not be webpack-bundled.
  serverExternalPackages: ["@electric-sql/pglite"],

  // Pin the workspace root: a stray lockfile in a parent directory otherwise
  // makes Turbopack infer the wrong project root.
  turbopack: { root: path.resolve(import.meta.dirname) },
};

export default nextConfig;
