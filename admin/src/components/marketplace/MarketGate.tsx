import type { ReactNode } from "react";
import { StatusBanner } from "../ui/StatusBanner";
import type { MarketCapabilities } from "../../lib/use-market-admin";

/**
 * Shows a marketplace view only when its command has an approved permission key that this
 * operator holds. Otherwise it says which of the two is missing and renders nothing else,
 * so no request is made that the server would refuse.
 */
export function MarketGate(props: {
  command: string;
  capabilities: MarketCapabilities | null;
  error: string | null;
  children: ReactNode;
}) {
  if (props.error) return <StatusBanner tone="error">{props.error}</StatusBanner>;
  if (!props.capabilities) return <StatusBanner tone="info">در حال بررسی دسترسی…</StatusBanner>;
  const entry = props.capabilities[props.command];
  if (!entry?.keyApproved) {
    return (
      <StatusBanner tone="warning">
        برای این بخش هنوز مجوزی در کاتالوگ دسترسی تصویب نشده است. تا زمان تصویب مالک، این بخش برای همه‌ی
        کاربران، از جمله مدیر ارشد، بسته می‌ماند.
      </StatusBanner>
    );
  }
  if (!entry.granted) return <StatusBanner tone="error">مجوز این بخش برای حساب شما ثبت نشده است.</StatusBanner>;
  return <>{props.children}</>;
}

/** True when the operator may send this command now (approved key and current grant). */
export function canRun(capabilities: MarketCapabilities | null, command: string): boolean {
  return Boolean(capabilities?.[command]?.keyApproved && capabilities[command].granted);
}
