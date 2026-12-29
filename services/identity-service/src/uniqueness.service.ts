import { ConflictException, Injectable } from "@nestjs/common";
import { query } from "./db";
import { normalizeIranianMobile } from "./validation/iran";

export type DuplicateField = "email" | "nationalId" | "mobile";

export type UniquenessConflict = {
  field: DuplicateField;
  /** Client recovery / support guidance per user-registration-authentication.md §3. */
  recovery: {
    passwordRecoveryPath: string;
    usernameRecoveryPath: string;
    messageKey: "duplicateRedirectRecovery";
  };
};

/**
 * Registration uniqueness checks (§3) — fail closed; never merge/transfer identifiers.
 */
@Injectable()
export class UniquenessService {
  /**
   * Throws ConflictException with DUPLICATE_IDENTIFIER and recovery paths when a conflict exists.
   */
  async assertRegistrationIdentifiersAvailable(input: {
    email: string;
    nationalId?: string;
    mobile?: string;
    checkIranianMobile: boolean;
  }): Promise<void> {
    const email = input.email.trim().toLowerCase();
    const emailHit = await query(
      `SELECT 1 FROM user_account
       WHERE lower(email) = $1 AND registration_lifecycle <> 'deactivated_incomplete'
       LIMIT 1`,
      [email],
    );
    if (emailHit.rowCount > 0) {
      this.throwDuplicate("email");
    }

    if (input.nationalId) {
      const nat = await query(
        `SELECT 1
         FROM iranian_national_identity ini
         JOIN user_account ua ON ua.user_account_id = ini.user_account_id
         WHERE ini.national_id_number = $1
           AND ua.registration_lifecycle <> 'deactivated_incomplete'
         LIMIT 1`,
        [input.nationalId],
      );
      if (nat.rowCount > 0) {
        this.throwDuplicate("nationalId");
      }
    }

    // The number of a company's representative is evidence about a person, who may also have an account of their own.
    if (input.checkIranianMobile && input.mobile) {
      const e164 = normalizeIranianMobile(input.mobile);
      if (e164) {
        const mob = await query(
          `SELECT 1
           FROM mobile_contact mc
           JOIN user_account ua ON ua.user_account_id = mc.user_account_id
           WHERE mc.e164_number = $1
             AND ua.registration_lifecycle <> 'deactivated_incomplete'
             AND ua.account_category <> 'legal_entity_operator'
           LIMIT 1`,
          [e164],
        );
        if (mob.rowCount > 0) {
          this.throwDuplicate("mobile");
        }
      }
    }
  }

  private throwDuplicate(field: DuplicateField): never {
    const conflict: UniquenessConflict = {
      field,
      recovery: {
        passwordRecoveryPath: "/auth/recover/password",
        usernameRecoveryPath: "/auth/recover/username",
        messageKey: "duplicateRedirectRecovery",
      },
    };
    throw new ConflictException({
      code: "DUPLICATE_IDENTIFIER",
      message: "An account with this identifier already exists. Use recovery or support.",
      field,
      recovery: conflict.recovery,
    });
  }
}
