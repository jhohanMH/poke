import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 100 % estático: sin servidor no puede haber llamadas a IA en tiempo de ejecución.
  output: "export",
  reactCompiler: true,
  env: { NEXT_PUBLIC_BUILD: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7) },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
