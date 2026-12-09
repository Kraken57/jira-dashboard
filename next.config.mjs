const isForgeBuild = process.env.FORGE_BUILD === "true";

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: isForgeBuild ? "export" : undefined,
  // Forge serves Custom UI under a versioned nested resource URL.
  assetPrefix: isForgeBuild ? "./" : undefined,
  ...(isForgeBuild && {
    webpack(config, { isServer, webpack }) {
      if (!isServer) {
        // PptxGenJS only loads these modules in its Node execution paths.
        config.plugins.push(new webpack.IgnorePlugin({
          resourceRegExp: /^node:(fs|https)$/,
          contextRegExp: /[\\/]pptxgenjs[\\/]dist$/,
        }));
      }
      return config;
    },
  }),
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
