import type { LegalDocument } from "@/lib/legal/documents";

/** SYNTHETIC. It shows the layout of a legal text and states nothing about Hamsu; the real texts are the owner's. */
const fa = "این متن نمونه است و فقط برای دیدن چیدمان صفحه نوشته شده است. هیچ تعهد یا قاعده‌ای را بیان نمی‌کند و جای متن مصوب را نمی‌گیرد.";
const en = "This is sample text, written only to show the layout of the page. It states no rule or commitment and does not replace the approved text.";
const count = [1, 2, 3, 4, 5];

export const SAMPLE_LEGAL: LegalDocument = {
  version: "sample-1",
  validFrom: "2026-12-21",
  sections: {
    fa: count.map((n) => ({ title: `عنوان نمونهٔ بخش ${n.toLocaleString("fa-IR")}`, paragraphs: [fa, `بند دوم بخش ${n.toLocaleString("fa-IR")}. ${fa}`] })),
    en: count.map((n) => ({ title: `Sample title of section ${n}`, paragraphs: [en, `Second paragraph of section ${n}. ${en}`] })),
  },
};
