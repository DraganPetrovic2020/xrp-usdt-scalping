/** @type {import('next').NextConfig} */
const nextConfig = {
  // The bot ⇄ dashboard protocol is shipped as TypeScript source from the workspace.
  transpilePackages: ['@xrp/shared'],
  images: {
    unoptimized: true,
  },
}

export default nextConfig
