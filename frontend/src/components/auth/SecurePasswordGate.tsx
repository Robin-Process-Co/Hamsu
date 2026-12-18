import { ReactNode, useEffect, useState } from "react";

type Channel = "pending" | "secure" | "insecure";

/**
 * Hides password fields until the browser confirms a secure context.
 * Public HTTP must not render a control that can submit a password.
 */
export function SecurePasswordGate({
  children,
  insecure,
}: {
  children: ReactNode;
  insecure: ReactNode;
}) {
  const [channel, setChannel] = useState<Channel>("pending");

  useEffect(() => {
    setChannel(window.isSecureContext ? "secure" : "insecure");
  }, []);

  if (channel === "pending") return null;
  if (channel === "insecure") return <>{insecure}</>;
  return <>{children}</>;
}

export function browserIsSecurePasswordContext(): boolean {
  return typeof window !== "undefined" && window.isSecureContext;
}
