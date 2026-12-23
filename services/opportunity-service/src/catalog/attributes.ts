/**
 * Technical attribute engine (Decision D-146). Pure functions: definitions are data kept in
 * `catalog_attribute`, so a new category or attribute needs no code change.
 */

export const DATA_TYPES = [
  "short_text", "long_text", "integer", "decimal", "numeric_range", "single_select", "multi_select",
  "boolean", "date", "document_reference",
] as const;
export type DataType = (typeof DATA_TYPES)[number];

export type AttributeOption = { value: string; labelFa: string; labelEn: string };

export type AttributeDefinition = {
  key: string;
  dataType: DataType;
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
  /** The organizer describing the goods, or a condition each participant must meet. */
  applicability: "organizer_specification" | "participant_requirement";
  /** `organizer_and_admin` values are never sent to participants. */
  visibility: "public" | "organizer_and_admin";
};

export type Problem = { field: string; code: string };

const DECIMAL = /^-?\d{1,20}(\.\d{1,10})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Exact comparison of two decimal strings; binary floats are never used for bounds. */
export function compareDecimal(a: string, b: string): number {
  const scaled = (value: string) => {
    const negative = value.startsWith("-");
    const [whole, fraction = ""] = value.replace("-", "").split(".");
    const n = BigInt(whole + fraction.padEnd(12, "0").slice(0, 12));
    return negative ? -n : n;
  };
  const x = scaled(a);
  const y = scaled(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

const canonicalDecimal = (value: string) => {
  const negative = value.startsWith("-");
  let [whole, fraction = ""] = value.replace("-", "").split(".");
  whole = whole.replace(/^0+(?=\d)/, "");
  fraction = fraction.replace(/0+$/, "");
  const body = fraction ? `${whole}.${fraction}` : whole;
  return negative && /[1-9]/.test(body) ? `-${body}` : body;
};

function asDecimal(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : null;
  return text !== null && DECIMAL.test(text) ? canonicalDecimal(text) : null;
}

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

function invalid(message: string, field: string): never {
  throw Object.assign(new Error(message), { definitionField: field });
}

/**
 * Checks one attribute definition written in the Admin Panel and returns it in canonical
 * form. Throws with `definitionField` set; the caller turns that into a 400.
 */
export function parseDefinition(input: unknown, index: number): AttributeDefinition {
  const at = (name: string) => `attributes[${index}].${name}`;
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("An attribute must be an object", `attributes[${index}]`);
  const raw = input as Record<string, unknown>;
  const key = typeof raw.key === "string" && /^[a-z][a-z0-9_]{0,59}$/.test(raw.key) ? raw.key : invalid("key must be a lower-case identifier", at("key"));
  const dataType = DATA_TYPES.includes(raw.dataType as DataType) ? (raw.dataType as DataType) : invalid("Unknown data type", at("dataType"));
  const labelFa = text(raw.labelFa, 1, 150) ?? invalid("A Persian label is required", at("labelFa"));
  const labelEn = text(raw.labelEn, 1, 150) ?? invalid("An English label is required", at("labelEn"));
  const optional = (name: string, max: number) => {
    const value = raw[name];
    if (value === undefined || value === null || value === "") return null;
    return text(value, 1, max) ?? invalid(`${name} is too long`, at(name));
  };
  const numeric = dataType === "integer" || dataType === "decimal" || dataType === "numeric_range";
  const bound = (name: "minValue" | "maxValue") => {
    const value = raw[name];
    if (value === undefined || value === null || value === "") return null;
    if (!numeric) invalid("Only numeric attributes have bounds", at(name));
    return asDecimal(value) ?? invalid("Must be a decimal string", at(name));
  };
  const minValue = bound("minValue");
  const maxValue = bound("maxValue");
  if (minValue !== null && maxValue !== null && compareDecimal(minValue, maxValue) > 0) invalid("Minimum is above maximum", at("minValue"));

  let maxLength: number | null = null;
  if (raw.maxLength !== undefined && raw.maxLength !== null && raw.maxLength !== "") {
    if (dataType !== "short_text" && dataType !== "long_text") invalid("Only text attributes have a length", at("maxLength"));
    const limit = dataType === "short_text" ? 200 : 4000;
    if (typeof raw.maxLength !== "number" || !Number.isInteger(raw.maxLength) || raw.maxLength < 1 || raw.maxLength > limit) {
      invalid(`Must be 1..${limit}`, at("maxLength"));
    }
    maxLength = raw.maxLength as number;
  }

  let options: AttributeOption[] | null = null;
  if (dataType === "single_select" || dataType === "multi_select") {
    if (!Array.isArray(raw.options) || raw.options.length < 1 || raw.options.length > 100) invalid("1..100 options are required", at("options"));
    const seen = new Set<string>();
    options = (raw.options as unknown[]).map((option, i) => {
      const o = (option ?? {}) as Record<string, unknown>;
      const value = typeof o.value === "string" && /^[a-z0-9][a-z0-9_-]{0,59}$/.test(o.value) ? o.value : invalid("Option value must be a lower-case identifier", at(`options[${i}].value`));
      if (seen.has(value)) invalid("Option values must be unique", at(`options[${i}].value`));
      seen.add(value);
      return {
        value,
        labelFa: text(o.labelFa, 1, 150) ?? invalid("A Persian label is required", at(`options[${i}].labelFa`)),
        labelEn: text(o.labelEn, 1, 150) ?? invalid("An English label is required", at(`options[${i}].labelEn`)),
      };
    });
  } else if (raw.options !== undefined && raw.options !== null) {
    invalid("Only selection attributes have options", at("options"));
  }

  const applicability = raw.applicability === undefined ? "organizer_specification" : raw.applicability;
  if (applicability !== "organizer_specification" && applicability !== "participant_requirement") invalid("Unknown applicability", at("applicability"));
  const visibility = raw.visibility === undefined ? "public" : raw.visibility;
  if (visibility !== "public" && visibility !== "organizer_and_admin") invalid("Unknown visibility", at("visibility"));
  if (applicability === "participant_requirement" && visibility !== "public") invalid("A participant requirement is always shown to participants", at("visibility"));
  if (applicability === "participant_requirement" && dataType === "document_reference") {
    invalid("Ask participants for a document through a document requirement", at("dataType"));
  }
  const displayOrder = raw.displayOrder === undefined ? index * 10 : raw.displayOrder;
  if (typeof displayOrder !== "number" || !Number.isInteger(displayOrder) || displayOrder < 0 || displayOrder > 100000) invalid("Must be a whole number", at("displayOrder"));
  if (raw.required !== undefined && typeof raw.required !== "boolean") invalid("Must be true or false", at("required"));

  return {
    key, dataType, labelFa, labelEn, helpFa: optional("helpFa", 500), helpEn: optional("helpEn", 500),
    unitLabel: optional("unitLabel", 30), required: raw.required === true, minValue, maxValue, maxLength, options,
    displayOrder: displayOrder as number,
    applicability: applicability as AttributeDefinition["applicability"],
    visibility: visibility as AttributeDefinition["visibility"],
  };
}

type Checked = { value: unknown } | { code: string };

function checkBounds(definition: AttributeDefinition, value: string): string | null {
  if (definition.minValue !== null && compareDecimal(value, definition.minValue) < 0) return "BELOW_MINIMUM";
  if (definition.maxValue !== null && compareDecimal(value, definition.maxValue) > 0) return "ABOVE_MAXIMUM";
  return null;
}

/** Checks one value against its definition and returns it in canonical form. */
export function checkValue(definition: AttributeDefinition, value: unknown): Checked {
  switch (definition.dataType) {
    case "short_text":
    case "long_text": {
      const limit = definition.maxLength ?? (definition.dataType === "short_text" ? 200 : 4000);
      if (typeof value !== "string" || !value.trim()) return { code: "INVALID" };
      return value.trim().length > limit ? { code: "TOO_LONG" } : { value: value.trim() };
    }
    case "integer":
    case "decimal": {
      const parsed = asDecimal(value);
      if (parsed === null || (definition.dataType === "integer" && parsed.includes("."))) return { code: "INVALID" };
      const bounds = checkBounds(definition, parsed);
      return bounds ? { code: bounds } : { value: parsed };
    }
    case "numeric_range": {
      const range = (value ?? {}) as Record<string, unknown>;
      const min = asDecimal(range.min);
      const max = asDecimal(range.max);
      if (typeof value !== "object" || Array.isArray(value) || min === null || max === null || compareDecimal(min, max) > 0) return { code: "INVALID" };
      const bounds = checkBounds(definition, min) ?? checkBounds(definition, max);
      return bounds ? { code: bounds } : { value: { min, max } };
    }
    case "single_select":
      return typeof value === "string" && definition.options!.some((o) => o.value === value) ? { value } : { code: "NOT_AN_OPTION" };
    case "multi_select": {
      if (!Array.isArray(value) || value.length === 0 || new Set(value).size !== value.length) return { code: "INVALID" };
      return value.every((v) => definition.options!.some((o) => o.value === v)) ? { value: [...value] } : { code: "NOT_AN_OPTION" };
    }
    case "boolean":
      return typeof value === "boolean" ? { value } : { code: "INVALID" };
    case "date":
      return isDate(value) ? { value } : { code: "INVALID" };
    case "document_reference":
      return typeof value === "string" && UUID.test(value) ? { value: value.toLowerCase() } : { code: "INVALID" };
  }
}

const empty = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);

/**
 * Checks a set of values against the definitions that apply to `applicability`.
 *
 * `complete: false` is a draft save: missing values are fine, but a present value must be
 * valid. `complete: true` is submission: required values must be present as well.
 * A key with no definition is reported, never dropped silently.
 */
export function checkValues(
  definitions: AttributeDefinition[],
  values: Record<string, unknown>,
  options: { applicability: AttributeDefinition["applicability"]; complete: boolean; prefix: string },
): { problems: Problem[]; values: Record<string, unknown> } {
  const problems: Problem[] = [];
  const out: Record<string, unknown> = {};
  const applicable = definitions.filter((d) => d.applicability === options.applicability);
  const byKey = new Map(applicable.map((d) => [d.key, d]));
  for (const key of Object.keys(values)) {
    if (!byKey.has(key) && !empty(values[key])) problems.push({ field: `${options.prefix}.${key}`, code: "UNKNOWN_ATTRIBUTE" });
  }
  for (const definition of applicable) {
    const value = values[definition.key];
    if (empty(value)) {
      if (options.complete && definition.required) problems.push({ field: `${options.prefix}.${definition.key}`, code: "REQUIRED" });
      continue;
    }
    const checked = checkValue(definition, value);
    if ("code" in checked) problems.push({ field: `${options.prefix}.${definition.key}`, code: checked.code });
    // A required participant declaration of yes/no is a confirmation: "no" does not satisfy it.
    else if (options.complete && definition.required && definition.applicability === "participant_requirement" && checked.value === false) {
      problems.push({ field: `${options.prefix}.${definition.key}`, code: "REQUIRED" });
    } else out[definition.key] = checked.value;
  }
  return { problems, values: out };
}
