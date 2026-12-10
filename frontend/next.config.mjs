/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  reactStrictMode: true,
  i18n: {
    defaultLocale: "fa",
    locales: ["fa", "en"],
    localeDetection: false,
  },
};

export default nextConfig;
