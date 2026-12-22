import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from "class-validator";
import {
  isValidIranianMobile,
  isValidIranianNationalId,
  isValidPasswordPolicy,
} from "./iran";
import { COUNTRY_CODES, isPastIsoDate } from "./legal-entity";

@ValidatorConstraint({ name: "iranianNationalId", async: false })
export class IranianNationalIdConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return typeof value === "string" && isValidIranianNationalId(value);
  }
  defaultMessage() {
    return "nationalId must be a valid Iranian national ID";
  }
}

/** Decorator: Iranian national ID checksum. */
export function IsIranianNationalId(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: IranianNationalIdConstraint,
    });
  };
}

@ValidatorConstraint({ name: "iranianMobile", async: false })
export class IranianMobileConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return typeof value === "string" && isValidIranianMobile(value);
  }
  defaultMessage() {
    return "mobile must be a valid Iranian mobile number";
  }
}

/** Decorator: Iranian mobile format. */
export function IsIranianMobile(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: IranianMobileConstraint,
    });
  };
}

@ValidatorConstraint({ name: "passwordPolicy", async: false })
export class PasswordPolicyConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return typeof value === "string" && isValidPasswordPolicy(value);
  }
  defaultMessage() {
    return "password must meet complexity requirements (min 8; upper, lower, digit, symbol)";
  }
}

/** Decorator: Docs §4.2 password policy. */
export function IsPasswordPolicy(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: PasswordPolicyConstraint,
    });
  };
}

@ValidatorConstraint({ name: "countryCode", async: false })
export class CountryCodeConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args?: { constraints?: unknown[] }) {
    const exclude = (args?.constraints?.[0] as string[] | undefined) ?? [];
    return typeof value === "string" && COUNTRY_CODES.has(value) && !exclude.includes(value);
  }
  defaultMessage() {
    return "must be an ISO 3166-1 alpha-2 country code";
  }
}

/** Decorator: ISO 3166-1 alpha-2 country code, optionally excluding some codes. */
export function IsCountryCode(options: { exclude?: string[] } = {}, validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [options.exclude ?? []],
      validator: CountryCodeConstraint,
    });
  };
}

@ValidatorConstraint({ name: "pastIsoDate", async: false })
export class PastIsoDateConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return isPastIsoDate(value);
  }
  defaultMessage() {
    return "must be a past date in YYYY-MM-DD form";
  }
}

/** Decorator: a real calendar date, not in the future. */
export function IsPastIsoDate(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: PastIsoDateConstraint,
    });
  };
}
