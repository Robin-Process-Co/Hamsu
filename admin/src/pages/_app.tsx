import type { AppProps } from "next/app";

export default function AdminApp({ Component, pageProps }: AppProps) {
  return <Component {...pageProps} />;
}
