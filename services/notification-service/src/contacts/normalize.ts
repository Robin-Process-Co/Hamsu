import { badRequest } from "../infra/errors";

/** Persian and Arabic-Indic digits to Latin. */
export const latinDigits = (value: string): string =>
  value.replace(/[۰-۹٠-٩]/g, (d) => String((d.charCodeAt(0) - (d >= "۰" ? 0x06f0 : 0x0660))));

/** E.164. A national Iranian mobile (09…) is read as +98; other countries need their code. */
export function normalizePhone(input: string): string {
  let value = latinDigits(input).replace(/[\s\-().]/g, "");
  if (value.startsWith("00")) value = `+${value.slice(2)}`;
  else if (/^09\d{9}$/.test(value)) value = `+98${value.slice(1)}`;
  if (!/^\+[1-9]\d{7,14}$/.test(value) || (value.startsWith("+98") && !/^\+989\d{9}$/.test(value))) {
    throw badRequest("VALIDATION_FAILED", "phone must be a mobile number in international format");
  }
  return value;
}

export function normalizeEmail(input: string): string {
  const value = input.trim().toLowerCase();
  if (value.length > 254 || !/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(value)) {
    throw badRequest("VALIDATION_FAILED", "email is not a valid address");
  }
  return value;
}

export const maskPhone = (e164: string): string => `${e164.slice(0, 3)}******${e164.slice(-3)}`;

export const maskEmail = (email: string): string => {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
};
