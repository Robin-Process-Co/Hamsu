import { domainToASCII } from "url";
import { ValidateBy, type ValidationOptions } from "class-validator";

/** One mailbox in the form that limits count by. The address itself is stored and used as it was typed. */
export type CountedMailbox = {
  /** With its `+tag`. */
  address: string;
  /** Without it. */
  mailbox: string;
  /** The name before `@` without tag and dots: a first filter for the database, the same for every form of a mailbox. */
  name: string;
};

const PLAIN = /^[^\s"\\()<>[\]:;,@]+@[^\s"\\()<>[\]:;,@]+$/u;
/** Aliases that other mail providers offer in their own way are not merged. */
const DOTS_MEAN_NOTHING = new Set(["gmail.com", "googlemail.com"]);

/** Null for an address that is not written plainly: quotes, escapes, comments, invisible or compatibility characters. */
export function countedMailbox(typed: string): CountedMailbox | null {
  const email = typed.trim().toLowerCase();
  if (!PLAIN.test(email)) return null;
  const [local, typedDomain] = email.split("@");
  if (local !== local.normalize("NFKC") || /\p{Default_Ignorable_Code_Point}/u.test(local)) return null;
  const ascii = domainToASCII(typedDomain);
  if (!ascii) return null;
  const domain = ascii === "googlemail.com" ? "gmail.com" : ascii;
  const plus = local.indexOf("+");
  const written = plus < 0 ? local : local.slice(0, plus);
  const tag = plus < 0 ? "" : local.slice(plus);
  const name = written.replace(/\./g, "");
  const counted = DOTS_MEAN_NOTHING.has(domain) ? name : written;
  return { address: `${counted}${tag}@${domain}`, mailbox: `${counted}@${domain}`, name };
}

/** Beside `@IsEmail()`, which also accepts quoted names. */
export function IsPlainAddress(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy({
    name: "isPlainAddress",
    validator: {
      validate: (value: unknown) => typeof value === "string" && countedMailbox(value) !== null,
      defaultMessage: () => "$property must be written without quotes or special characters",
    },
  }, options);
}
