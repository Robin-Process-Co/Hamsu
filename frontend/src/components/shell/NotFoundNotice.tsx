import Link from "next/link";
import { useTranslation } from "next-i18next/pages";
import { AuthLayout } from "@/components/auth/AuthLayout";
import buttonStyles from "@/components/ui/Button.module.css";

/** What an address without a page shows. */
export function NotFoundNotice() {
  const { t } = useTranslation("common");
  return (
    <AuthLayout title={t("common:notFoundTitle")} subtitle={t("common:notFoundBody")}>
      <Link href="/" className={`${buttonStyles.button} ${buttonStyles.primary} ${buttonStyles.block}`}>
        {t("common:backHome")}
      </Link>
    </AuthLayout>
  );
}
