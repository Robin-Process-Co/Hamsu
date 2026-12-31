import { RequestListPage, type RequestKind } from "../../../components/RequestLists";
import { PRIVACY_STATUS_LABELS, PRIVACY_STATUS_TONES, PRIVACY_TYPE_LABELS, parsePrivacyList, type PrivacyRow } from "../../../lib/privacy-request-view";

const KIND: RequestKind<PrivacyRow> = {
  title: "درخواست‌های حریم خصوصی", support: "آنچه کاربران دربارهٔ اطلاعات خودشان خواسته‌اند.", idBase: "privacy",
  api: "/api/privacy-requests", page: "/identity/privacy-requests",
  parse: parsePrivacyList, nameOf: (row) => PRIVACY_TYPE_LABELS[row.type], labels: PRIVACY_STATUS_LABELS, tones: PRIVACY_STATUS_TONES,
};

/** Requests of people about their own data (D-350). */
export default function PrivacyRequestsPage() {
  return <RequestListPage kind={KIND} />;
}
