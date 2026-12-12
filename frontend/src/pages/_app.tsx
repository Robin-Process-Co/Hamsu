import "@/styles/globals.css";
import type { AppProps } from "next/app";
import { appWithTranslation } from "next-i18next/pages";
import { useRouter } from "next/router";
import { useEffect } from "react";
import nextI18NextConfig from "../../next-i18next.config.js";

function App({ Component, pageProps }: AppProps) {
  const router = useRouter();

  useEffect(() => {
    const locale = router.locale ?? "fa";
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "fa" ? "rtl" : "ltr";
  }, [router.locale]);

  return <Component {...pageProps} />;
}

export default appWithTranslation(App, nextI18NextConfig);
