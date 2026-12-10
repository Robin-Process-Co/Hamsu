import { Head, Html, Main, NextScript } from "next/document";
import type { DocumentContext, DocumentInitialProps } from "next/document";
import Document from "next/document";

type Props = DocumentInitialProps & { locale?: string };

class HamsuDocument extends Document<Props> {
  static async getInitialProps(ctx: DocumentContext): Promise<Props> {
    const initialProps = await Document.getInitialProps(ctx);
    return { ...initialProps, locale: ctx.locale };
  }

  render() {
    const locale = this.props.locale ?? "fa";
    const dir = locale === "fa" ? "rtl" : "ltr";
    return (
      <Html lang={locale} dir={dir}>
        <Head>
          <link
            rel="icon"
            href="/favicon-32.png"
            type="image/png"
            sizes="32x32"
          />
          <link
            rel="icon"
            href="/favicon-16.png"
            type="image/png"
            sizes="16x16"
          />
          <link rel="apple-touch-icon" href="/favicon-48.png" />
        </Head>
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}

export default HamsuDocument;
