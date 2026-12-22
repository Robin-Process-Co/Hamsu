import { COMPANY_TYPES, COUNTRY_CODES } from "@/lib/countries";

/**
 * Client checks for structured legal-entity registration (D-123 amendment 2026-12-22, TASK 13C).
 * Mirrors identity-service `StartRegistrationDto`; the server remains authoritative. Returns
 * i18n keys under `auth:` so every blank or invalid field gets visible feedback.
 */
export type LegalEntityInput = {
  legalName: string;
  countryOfIncorporation: string;
  companyType: string;
  companyTypeOther: string;
  registrationNumber: string;
  registrationDate: string;
  ceoFirstName: string;
  ceoLastName: string;
  ceoNationality: string;
};

/** Persian and Arabic-Indic digits to Latin; everything else unchanged. */
export function toLatinDigits(value: string): string {
  return value
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

const REGISTRATION_NUMBER = /^[0-9A-Za-z][0-9A-Za-z/\-. ]{0,49}$/;

/** `YYYY-MM-DD`, a real calendar date from 1800 up to today. */
export function isPastIsoDate(value: string, today: Date = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  if (date.getUTCFullYear() < 1800) return false;
  return date.getTime() <= Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
}

export function legalEntityFieldErrors(
  input: LegalEntityInput,
  message: (key: string) => string,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const required = (field: keyof LegalEntityInput) => {
    if (!input[field].trim()) errors[field] = message("fieldRequired");
  };
  required("legalName");
  if (!COUNTRY_CODES.includes(input.countryOfIncorporation)) {
    errors.countryOfIncorporation = message("selectRequired");
  }
  if (!(COMPANY_TYPES as readonly string[]).includes(input.companyType)) {
    errors.companyType = message("selectRequired");
  } else if (input.companyType === "other") {
    required("companyTypeOther");
  }
  const registrationNumber = toLatinDigits(input.registrationNumber).trim();
  if (!registrationNumber) errors.registrationNumber = message("fieldRequired");
  else if (!REGISTRATION_NUMBER.test(registrationNumber)) {
    errors.registrationNumber = message("registrationNumberInvalid");
  }
  if (input.registrationDate && !isPastIsoDate(input.registrationDate)) {
    errors.registrationDate = message("registrationDateInvalid");
  }
  required("ceoFirstName");
  required("ceoLastName");
  if (!COUNTRY_CODES.includes(input.ceoNationality)) errors.ceoNationality = message("selectRequired");
  return errors;
}
