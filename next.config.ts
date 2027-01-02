import type { NextConfig } from "next";

const releaseCommit = process.env.HELIXIS_RELEASE_BUILD_COMMIT;
if (releaseCommit !== undefined && !/^[a-f0-9]{40}$/.test(releaseCommit)) throw Error("Invalid release build commit");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone",
  ...(releaseCommit ? { generateBuildId: async () => releaseCommit } : {}),
};

export default nextConfig;
