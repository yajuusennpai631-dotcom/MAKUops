import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Railway料金削減: standalone出力にしてnpm/next startの親プロセスを無くす
  output: "standalone",
};

export default nextConfig;