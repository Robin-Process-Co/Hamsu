import { useEffect } from "react";
import { useRouter } from "next/router";

/** Legacy path — operational UI lives under /identity/foreign/identity. */
export default function LegacyNonIranianRedirect() {
  const router = useRouter();
  useEffect(() => {
    void router.replace("/identity/foreign/identity");
  }, [router]);
  return null;
}
