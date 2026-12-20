import { createElement, type ReactNode } from "react";

type LinkProps = {
  href: string;
  children?: ReactNode;
  locale?: string;
  as?: string;
  className?: string;
  title?: string;
  tabIndex?: number;
  "aria-label"?: string;
  "aria-current"?: "true" | "false" | boolean;
};

export default function Link({
  href,
  children,
  locale: _locale,
  as: _as,
  ...rest
}: LinkProps) {
  return createElement("a", { href, ...rest }, children);
}
