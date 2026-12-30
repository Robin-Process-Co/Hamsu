import { useMemo } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { DateField } from "@/components/ui/DateField";
import { SelectField, TextField } from "@/components/ui/TextField";
import { dateFieldLabels } from "@/components/ui/dateFieldLabels";
import type { PassportSubmission } from "@/lib/auth/api";
import { countryOptions } from "@/lib/countries";
import { isoToParts, todayIso } from "@/lib/date/calendar";
import { toLatinDigits } from "@/lib/validation/iran";
import styles from "./verification.module.css";

export type PassportValues = {
  legalName: string;
  nationality: string;
  secondNationality: string;
  birthDate: string;
  country: string;
  number: string;
  expiresOn: string;
};

export const EMPTY_PASSPORT: PassportValues = {
  legalName: "", nationality: "", secondNationality: "", birthDate: "", country: "", number: "", expiresOn: "",
};

/** The fields that are empty or no date, under the names the server uses for them. */
export function passportErrors(values: PassportValues, t: (key: string) => string): Record<string, string> {
  const { legalName, nationality, birthDate, country, number, expiresOn } = values;
  const wrong: Record<string, string> = {};
  for (const [field, value] of Object.entries({ legalName, nationalities: nationality, birthDate, countryOfIssuance: country, passportNumber: number, expiresOn })) {
    if (!value.trim()) wrong[field] = t("verification:passport.required");
  }
  // The date field gives back the person's own text when it is not a date.
  if (birthDate && !isoToParts(birthDate)) wrong.birthDate = t("verification:passport.dateInvalid");
  if (expiresOn && !isoToParts(expiresOn)) wrong.expiresOn = t("verification:passport.dateInvalid");
  return wrong;
}

export function passportSubmission(values: PassportValues): PassportSubmission {
  return {
    countryOfIssuance: values.country,
    passportNumber: toLatinDigits(values.number).trim(),
    legalName: values.legalName.trim(),
    nationalities: [values.nationality, values.secondNationality].filter(Boolean),
    birthDate: values.birthDate,
    expiresOn: values.expiresOn,
  };
}

/** What a person with Iranian nationality is told here (OD-099): the two forms have different ways on, and neither can be finished online. */
export const iranianNoteKey = (ceo: boolean): string => (ceo ? "verification:foreignCompany.iranianCeo" : "verification:passport.iranianPath");

/** The passport of an applicant, or of the CEO of a foreign company. */
export function PassportFields({ values, onChange, errorOf, disabled, ceo = false }: {
  values: PassportValues;
  onChange: (part: Partial<PassportValues>) => void;
  errorOf: (field: string) => string | undefined;
  disabled: boolean;
  /** The passport is of the CEO of a foreign company, not of the person at the screen. */
  ceo?: boolean;
}) {
  const { t } = useTranslation(["verification", "common"]);
  const locale = useRouter().locale ?? "fa";
  // Iran is no choice in any of the lists: whoever has Iranian nationality is verified through the Iranian path (OD-099).
  const foreignCountries = useMemo(() => countryOptions(locale).filter((option) => option.value !== "IR"), [locale]);
  // A passport prints its dates in the Gregorian calendar, whatever the language of the page.
  const dateLabels = {
    ...dateFieldLabels(t),
    format: t("verification:passport.dateFormat"),
    placeholder: t("verification:passport.datePlaceholder"),
  };
  return (
    <>
      <TextField
        id="passport-name"
        label={t("verification:passport.legalName")}
        helpText={t("verification:passport.legalNameHelp")}
        value={values.legalName}
        onChange={(e) => onChange({ legalName: e.target.value })}
        maxLength={200}
        autoComplete={ceo ? "off" : "name"}
        required
        isolateLtr
        disabled={disabled}
        error={errorOf("legalName")}
      />
      <div className={styles.passportPairs}>
        <SelectField
          id="passport-nationality"
          label={t("verification:passport.nationality")}
          value={values.nationality}
          onChange={(e) => onChange({ nationality: e.target.value })}
          options={foreignCountries}
          placeholder={t("verification:passport.selectCountry")}
          required
          disabled={disabled}
          error={errorOf("nationalities")}
        />
        <SelectField
          id="passport-second-nationality"
          label={t("verification:passport.secondNationality")}
          optionalLabel={t("common:optional")}
          helpText={`${t("verification:passport.secondNationalityHelp")} ${t(iranianNoteKey(ceo))}`}
          value={values.secondNationality}
          onChange={(e) => onChange({ secondNationality: e.target.value })}
          options={foreignCountries}
          placeholder={t("verification:passport.none")}
          disabled={disabled}
        />
        <DateField
          id="passport-birth-date"
          label={t("verification:passport.birthDate")}
          value={values.birthDate}
          onChange={(birthDate) => onChange({ birthDate })}
          locale={locale}
          calendar="gregorian"
          labels={dateLabels}
          max={todayIso()}
          required
          disabled={disabled}
          error={errorOf("birthDate")}
        />
        <SelectField
          id="passport-country"
          label={t("verification:passport.country")}
          value={values.country}
          onChange={(e) => onChange({ country: e.target.value })}
          options={foreignCountries}
          placeholder={t("verification:passport.selectCountry")}
          required
          disabled={disabled}
          error={errorOf("countryOfIssuance")}
        />
        <TextField
          id="passport-number"
          label={t("verification:passport.number")}
          value={values.number}
          onChange={(e) => onChange({ number: e.target.value })}
          maxLength={20}
          autoComplete="off"
          required
          isolateLtr
          disabled={disabled}
          error={errorOf("passportNumber")}
        />
        <DateField
          id="passport-expiry"
          label={t("verification:passport.expiresOn")}
          value={values.expiresOn}
          onChange={(expiresOn) => onChange({ expiresOn })}
          locale={locale}
          calendar="gregorian"
          labels={dateLabels}
          min={todayIso()}
          required
          disabled={disabled}
          error={errorOf("expiresOn")}
        />
      </div>
    </>
  );
}
