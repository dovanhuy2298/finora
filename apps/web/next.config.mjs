/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@finora/shared'],
  // Browser calls /api/*; the Route Handler in src/app/api/[...path]/route.ts streams it to the api service
  // (not exposed to the host). A rewrites() proxy was dropped: it cuts requests off after ~30s.
};
export default nextConfig;
