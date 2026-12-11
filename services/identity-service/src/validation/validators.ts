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
