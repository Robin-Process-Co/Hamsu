import { RequestListPage, type RequestKind } from "../../../components/RequestLists";
import { CATEGORY_STATUS_LABELS, CATEGORY_STATUS_TONES, changeWords, parseCategoryList, type CategoryRow } from "../../../lib/category-correction-view";

const KIND: RequestKind<CategoryRow> = {
  title: "درخواست‌های اصلاح نوع حساب", support: "کاربرانی که می‌گویند ایرانی یا غیرایرانی بودن حسابشان نادرست ثبت شده است.", idBase: "category",
  api: "/api/category-corrections", page: "/identity/category-corrections",
  parse: parseCategoryList, nameOf: changeWords, labels: CATEGORY_STATUS_LABELS, tones: CATEGORY_STATUS_TONES,
};

/** Requests to correct whether an account is Iranian or not (D-348). */
export default function CategoryCorrectionsPage() {
  return <RequestListPage kind={KIND} />;
}
