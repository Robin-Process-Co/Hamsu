-- The rest of a foreign person's passport (Decision D-209 item 3, D-221 item 1). Forward-only and additive.
-- What the applicant states; it becomes evidence only through a reviewer's decision. The image is not part of this.
-- A row recorded before this migration has none of the four values.
ALTER TABLE passport_document
  -- As printed in the passport.
  ADD COLUMN legal_name TEXT NULL,
  -- ISO 3166-1 alpha-2. Never taken from the country that issued the document.
  ADD COLUMN nationality_country_codes TEXT[] NULL,
  ADD COLUMN birth_date DATE NULL,
  -- The last day on which the passport is valid.
  ADD COLUMN expires_on DATE NULL,
  ADD CONSTRAINT passport_document_details_check CHECK (
    num_nulls(legal_name, nationality_country_codes, birth_date, expires_on) = 4
    OR (num_nulls(legal_name, nationality_country_codes, birth_date, expires_on) = 0
      AND btrim(legal_name) <> '' AND cardinality(nationality_country_codes) BETWEEN 1 AND 5
      AND array_position(nationality_country_codes, NULL) IS NULL AND birth_date < expires_on));
