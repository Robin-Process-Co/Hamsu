/** Shapes returned by the catalog commands of `opportunity-service` (Decision D-146). */

export type CatalogEntry = { code: string; kind?: string; scope?: string; labelFa: string; labelEn: string; active: boolean; rowVersion: string };

export type CatalogCategory = {
  categoryId: string;
  parentCategoryId: string | null;
  code: string;
  labelFa: string;
  labelEn: string;
  descriptionFa: string | null;
  descriptionEn: string | null;
  displayOrder: number;
  active: boolean;
  rowVersion: string;
  publishedTemplateVersion?: number | null;
  draftTemplateVersion?: number | null;
};

export type CatalogProduct = {
  productId: string;
  categoryId: string;
  nameFa: string;
  nameEn: string;
  grade: string | null;
  descriptionFa: string | null;
  descriptionEn: string | null;
  standardReference: string | null;
  active: boolean;
  rowVersion: string;
};

export type AttributeOption = { value: string; labelFa: string; labelEn: string };

export type CatalogAttribute = {
  key: string;
  dataType: string;
  labelFa: string;
  labelEn: string;
  helpFa: string | null;
  helpEn: string | null;
  unitLabel: string | null;
  required: boolean;
  minValue: string | null;
  maxValue: string | null;
  maxLength: number | null;
  options: AttributeOption[] | null;
  displayOrder: number;
  applicability: string;
  visibility: string;
};

export type CatalogRequirement = {
  key: string;
  labelFa: string;
  labelEn: string;
  helpFa: string | null;
  helpEn: string | null;
  party: string;
  required: boolean;
  displayOrder: number;
};

export type CatalogTemplate = {
  templateVersionId: string;
  categoryId: string;
  versionNo: number;
  status: "draft" | "published" | "retired";
  quantityUnits: string[];
  priceUnits: string[];
  packagingCodes: string[];
  rowVersion: string;
  createdBy: string;
  createdAt: string;
  publishedBy: string | null;
  publishedAt: string | null;
  attributes: CatalogAttribute[];
  documentRequirements: CatalogRequirement[];
};

export type Catalog = {
  categories: CatalogCategory[];
  products: CatalogProduct[];
  units: CatalogEntry[];
  packaging: CatalogEntry[];
  deliveryBases: CatalogEntry[];
};

export type CategoryDetail = { category: CatalogCategory; products: CatalogProduct[]; templates: CatalogTemplate[] };
