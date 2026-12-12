import type { ButtonHTMLAttributes } from "react";
import styles from "./Button.module.css";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button(
  props: ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: Variant;
    block?: boolean;
  },
) {
  const { variant = "primary", block, className, type = "button", ...rest } = props;
  return (
    <button
      type={type}
      className={[
        styles.button,
        styles[variant],
        block ? styles.block : "",
        className || "",
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    />
  );
}
