import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 100 % estático: sin servidor no puede haber llamadas a IA en tiempo de ejecución.
  output: "export",
  reactCompiler: true,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
