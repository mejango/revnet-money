const SECURITY_HEADERS = [
  {
    key: "Content-Security-Policy",
    value:
      "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors https://app.safe.global https://app.5afe.dev https://plugin.money https://www.plugin.money",
  },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The TypeScript 6 compatibility package exposes the compiler API and a
  // `tsc6` binary. Next's CLI mode looks for `tsc`, so retain the API path for
  // build type checks and tsconfig aliases; the standalone check uses TS 7.
  experimental: { useTypeScriptCli: false },
  // The git SHA is set at build and run time by the Dockerfile. Next appends it
  // to asset URLs and navigation requests, and hard-navigates a tab whose
  // deployment differs from the server's instead of failing on stale chunks
  // and Server Action IDs.
  deploymentId: process.env.NEXT_PUBLIC_VERSION,
  output: "standalone",
  outputFileTracingRoot: __dirname,
  // Compile the browser proof route only in deterministic browser builds. It
  // exercises Center through Chromium's native fetch without shipping a test
  // endpoint in production.
  pageExtensions:
    process.env.NEXT_PUBLIC_DETERMINISTIC_BROWSER === "true"
      ? ["tsx", "ts", "jsx", "js", "browsertest.tsx"]
      : ["tsx", "ts", "jsx", "js"],
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        source: "/manifest.json",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
      // Next serves public/ files with max-age=0, and link-preview proxies
      // (Discord's included) won't hold onto uncacheable media — the embed
      // keeps its blurhash placeholder and never shows the image. These are
      // stable brand assets; a day of cache is safe and correct.
      {
        source: "/assets/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
    ];
  },
  webpack(config, { webpack, isServer }) {
    // Next's client defaults (20 KB minimum chunk, 25 initial requests) leave modules
    // that several routes share copied into each route's chunks. Smaller shared chunks
    // and more initial requests (cheap over HTTP/2) remove 3.5-15 KiB gzip per route.
    if (!isServer && config.optimization.splitChunks) {
      const chunks = config.optimization.splitChunks;
      Object.assign(chunks, { minSize: 3500, maxInitialRequests: 90, maxAsyncRequests: 60 });
      // Keep one client copy of the split forms' controls and encoders. Otherwise the
      // same select ships in four chunks and the same button in thirteen.
      const sharedModules = new Map([
        // The project layout and lazy shop dialogs otherwise carry three copies of the same inventory and media reads.
        [require.resolve("./src/app/[slug]/components/v6/shop/shopLib.ts"), "shop-inventory"],
        [require.resolve("./src/components/ui/button.tsx"), "form-button"],
        [require.resolve("./src/components/ui/select.tsx"), "form-select"],
        [require.resolve("./src/components/shop/itemDraft.ts"), "form-itemDraft"],
        [require.resolve("./src/lib/split-recipient.ts"), "form-split-recipient"],
      ]);
      chunks.cacheGroups.sharedFormModule = {
        test: (module) => sharedModules.has(module.resource),
        name: (module) => sharedModules.get(module.resource),
        chunks: "all",
        enforce: true,
        priority: 50,
      };
    }
    config.externals.push("pino-pretty", "lokijs", "encoding");
    config.resolve.fallback = { ...config.resolve.fallback, fs: false, net: false, tls: false };
    // @coinbase/wallet-sdk's worker ends in `export {}`, which Next's minifier
    // rejects when webpack emits it as a classic worker.
    config.plugins.push(
      new webpack.NormalModuleReplacementPlugin(
        /[\\/]HeartbeatWorker(\.js)?$/,
        `${__dirname}/src/vendor/HeartbeatWorker.js`,
      ),
    );
    return config;
  },
  images: {
    // Content-addressed project media and hashed app artwork can safely retain
    // optimized variants for a year.
    minimumCacheTTL: 60 * 60 * 24 * 365,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.stamp.fyi",
        port: "",
        pathname: "/avatar/**",
      },
      {
        protocol: "https",
        hostname: "juicebox.center",
        port: "",
        pathname: "/ipfs/**",
      },
    ],
    unoptimized: false,
  },
};
