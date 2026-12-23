-- Decisions D-146 (product catalog and technical attributes), D-147 (delivery and commercial
-- terms) and D-148 (attachments). Forward-only (D-084). Owned by opportunity-service.

-- ---------------------------------------------------------------------------------------
-- Reference lists (Admin-managed, D-146)
-- ---------------------------------------------------------------------------------------

CREATE TABLE catalog_unit (
  unit_code    TEXT PRIMARY KEY CHECK (unit_code ~ '^[A-Za-z0-9][A-Za-z0-9/._%-]{0,29}$'),
  kind         TEXT NOT NULL CHECK (kind IN ('quantity', 'price')),
  label_fa     TEXT NOT NULL CHECK (length(label_fa) BETWEEN 1 AND 100),
  label_en     TEXT NOT NULL CHECK (length(label_en) BETWEEN 1 AND 100),
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  row_version  BIGINT NOT NULL DEFAULT 1,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE catalog_packaging (
  packaging_code TEXT PRIMARY KEY CHECK (packaging_code ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  label_fa       TEXT NOT NULL CHECK (length(label_fa) BETWEEN 1 AND 100),
  label_en       TEXT NOT NULL CHECK (length(label_en) BETWEEN 1 AND 100),
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  row_version    BIGINT NOT NULL DEFAULT 1,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE catalog_delivery_basis (
  basis_code   TEXT PRIMARY KEY CHECK (basis_code ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  scope        TEXT NOT NULL CHECK (scope IN ('domestic', 'international')),
  label_fa     TEXT NOT NULL CHECK (length(label_fa) BETWEEN 1 AND 100),
  label_en     TEXT NOT NULL CHECK (length(label_en) BETWEEN 1 AND 100),
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  row_version  BIGINT NOT NULL DEFAULT 1,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- ---------------------------------------------------------------------------------------
-- Categories, products and versioned templates (D-146)
-- ---------------------------------------------------------------------------------------

CREATE TABLE catalog_category (
  category_id        UUID PRIMARY KEY,
  parent_category_id UUID NULL REFERENCES catalog_category (category_id),
  code               TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9_-]{0,59}$'),
  label_fa           TEXT NOT NULL CHECK (length(label_fa) BETWEEN 1 AND 150),
  label_en           TEXT NOT NULL CHECK (length(label_en) BETWEEN 1 AND 150),
  description_fa     TEXT NULL CHECK (length(description_fa) <= 2000),
  description_en     TEXT NULL CHECK (length(description_en) <= 2000),
  display_order      INTEGER NOT NULL DEFAULT 0,
  active             BOOLEAN NOT NULL DEFAULT TRUE,
  row_version        BIGINT NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (parent_category_id IS DISTINCT FROM category_id)
);
CREATE INDEX catalog_category_parent_idx ON catalog_category (parent_category_id, display_order);

CREATE TABLE catalog_product (
  product_id         UUID PRIMARY KEY,
  category_id        UUID NOT NULL REFERENCES catalog_category (category_id),
  name_fa            TEXT NOT NULL CHECK (length(name_fa) BETWEEN 1 AND 150),
  name_en            TEXT NOT NULL CHECK (length(name_en) BETWEEN 1 AND 150),
  grade              TEXT NULL CHECK (length(grade) <= 100),
  description_fa     TEXT NULL CHECK (length(description_fa) <= 2000),
  description_en     TEXT NULL CHECK (length(description_en) <= 2000),
  standard_reference TEXT NULL CHECK (length(standard_reference) <= 300),
  active             BOOLEAN NOT NULL DEFAULT TRUE,
  row_version        BIGINT NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX catalog_product_category_idx ON catalog_product (category_id, name_en);

-- One template per category, in numbered versions. A published version never changes.
CREATE TABLE catalog_template_version (
  template_version_id UUID PRIMARY KEY,
  category_id         UUID NOT NULL REFERENCES catalog_category (category_id),
  version_no          INTEGER NOT NULL CHECK (version_no >= 1),
  status              TEXT NOT NULL CHECK (status IN ('draft', 'published', 'retired')),
  quantity_units      TEXT[] NOT NULL DEFAULT '{}',
  price_units         TEXT[] NOT NULL DEFAULT '{}',
  packaging_codes     TEXT[] NOT NULL DEFAULT '{}',
  row_version         BIGINT NOT NULL DEFAULT 1,
  created_by          TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  published_by        TEXT NULL,
  published_at        TIMESTAMPTZ NULL,
  UNIQUE (category_id, version_no),
  CHECK ((status = 'draft') = (published_at IS NULL))
);
CREATE UNIQUE INDEX catalog_template_one_draft_idx ON catalog_template_version (category_id) WHERE status = 'draft';
CREATE UNIQUE INDEX catalog_template_one_published_idx ON catalog_template_version (category_id) WHERE status = 'published';

CREATE TABLE catalog_attribute (
  attribute_id        UUID PRIMARY KEY,
  template_version_id UUID NOT NULL REFERENCES catalog_template_version (template_version_id) ON DELETE CASCADE,
  attribute_key       TEXT NOT NULL CHECK (attribute_key ~ '^[a-z][a-z0-9_]{0,59}$'),
  data_type           TEXT NOT NULL CHECK (data_type IN (
                        'short_text', 'long_text', 'integer', 'decimal', 'numeric_range', 'single_select',
                        'multi_select', 'boolean', 'date', 'document_reference')),
  label_fa            TEXT NOT NULL CHECK (length(label_fa) BETWEEN 1 AND 150),
  label_en            TEXT NOT NULL CHECK (length(label_en) BETWEEN 1 AND 150),
  help_fa             TEXT NULL CHECK (length(help_fa) <= 500),
  help_en             TEXT NULL CHECK (length(help_en) <= 500),
  unit_label          TEXT NULL CHECK (length(unit_label) <= 30),
  required            BOOLEAN NOT NULL DEFAULT FALSE,
  min_value           NUMERIC(38, 12) NULL,
  max_value           NUMERIC(38, 12) NULL,
  max_length          INTEGER NULL CHECK (max_length BETWEEN 1 AND 4000),
  -- [{ "value": "group_1", "labelFa": "…", "labelEn": "…" }] for the two selection types.
  options             JSONB NULL,
  display_order       INTEGER NOT NULL DEFAULT 0,
  -- Whose statement it is: the organizer describing the goods, or a condition a participant must meet.
  applicability       TEXT NOT NULL DEFAULT 'organizer_specification'
                        CHECK (applicability IN ('organizer_specification', 'participant_requirement')),
  -- `organizer_and_admin` values are never sent to participants (anonymity, D-113).
  visibility          TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'organizer_and_admin')),
  UNIQUE (template_version_id, attribute_key),
  CHECK (min_value IS NULL OR max_value IS NULL OR min_value <= max_value),
  CHECK ((data_type IN ('single_select', 'multi_select')) = (options IS NOT NULL))
);
CREATE INDEX catalog_attribute_order_idx ON catalog_attribute (template_version_id, display_order);

CREATE TABLE catalog_document_requirement (
  requirement_id      UUID PRIMARY KEY,
  template_version_id UUID NOT NULL REFERENCES catalog_template_version (template_version_id) ON DELETE CASCADE,
  requirement_key     TEXT NOT NULL CHECK (requirement_key ~ '^[a-z][a-z0-9_]{0,59}$'),
  label_fa            TEXT NOT NULL CHECK (length(label_fa) BETWEEN 1 AND 150),
  label_en            TEXT NOT NULL CHECK (length(label_en) BETWEEN 1 AND 150),
  help_fa             TEXT NULL CHECK (length(help_fa) <= 500),
  help_en             TEXT NULL CHECK (length(help_en) <= 500),
  party               TEXT NOT NULL CHECK (party IN ('organizer', 'participant')),
  required            BOOLEAN NOT NULL DEFAULT FALSE,
  display_order       INTEGER NOT NULL DEFAULT 0,
  UNIQUE (template_version_id, requirement_key)
);

CREATE FUNCTION catalog_template_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'a published template version is never deleted' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' THEN
    -- The only change after publication is retirement by a later version.
    IF NOT (OLD.status = 'published' AND NEW.status = 'retired')
       OR NEW.category_id IS DISTINCT FROM OLD.category_id
       OR NEW.version_no IS DISTINCT FROM OLD.version_no
       OR NEW.quantity_units IS DISTINCT FROM OLD.quantity_units
       OR NEW.price_units IS DISTINCT FROM OLD.price_units
       OR NEW.packaging_codes IS DISTINCT FROM OLD.packaging_codes
       OR NEW.published_at IS DISTINCT FROM OLD.published_at
       OR NEW.published_by IS DISTINCT FROM OLD.published_by THEN
      RAISE EXCEPTION 'a published template version is immutable (D-146)' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER catalog_template_guard_trg BEFORE UPDATE OR DELETE ON catalog_template_version
  FOR EACH ROW EXECUTE FUNCTION catalog_template_guard();

CREATE FUNCTION catalog_template_child_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  version_id UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD.template_version_id ELSE NEW.template_version_id END;
  current_status TEXT;
BEGIN
  SELECT status INTO current_status FROM catalog_template_version WHERE template_version_id = version_id;
  -- A missing parent means the draft itself is being deleted (cascade).
  IF current_status IS NOT NULL AND current_status <> 'draft' THEN
    RAISE EXCEPTION 'attributes and requirements of a published template version are immutable (D-146)'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER catalog_attribute_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON catalog_attribute
  FOR EACH ROW EXECUTE FUNCTION catalog_template_child_guard();
CREATE TRIGGER catalog_document_requirement_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON catalog_document_requirement
  FOR EACH ROW EXECUTE FUNCTION catalog_template_child_guard();

CREATE TABLE catalog_audit (
  audit_id       UUID PRIMARY KEY,
  entity_type    TEXT NOT NULL,
  entity_id      TEXT NOT NULL,
  action         TEXT NOT NULL,
  operator_id    TEXT NOT NULL,
  correlation_id TEXT NULL,
  before_value   JSONB NULL,
  after_value    JSONB NULL,
  occurred_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX catalog_audit_entity_idx ON catalog_audit (entity_type, entity_id, occurred_at);
CREATE INDEX catalog_audit_time_idx ON catalog_audit (occurred_at DESC, audit_id);
CREATE TRIGGER catalog_audit_append_only BEFORE UPDATE OR DELETE ON catalog_audit
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- ---------------------------------------------------------------------------------------
-- Opportunity: product, specifications, delivery and commercial terms (D-146, D-147)
-- ---------------------------------------------------------------------------------------

ALTER TABLE opportunity
  ADD COLUMN category_id              UUID NULL REFERENCES catalog_category (category_id),
  ADD COLUMN product_id               UUID NULL REFERENCES catalog_product (product_id),
  -- Bound when the draft is submitted for approval; the snapshot is what participants and reviewers see.
  ADD COLUMN template_version_id      UUID NULL REFERENCES catalog_template_version (template_version_id),
  ADD COLUMN specification_values     JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN specification_snapshot   JSONB NULL,
  ADD COLUMN document_requirements    JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN packaging_code           TEXT NULL REFERENCES catalog_packaging (packaging_code),
  ADD COLUMN standard_reference       TEXT NULL CHECK (length(standard_reference) <= 300),
  ADD COLUMN producer                 TEXT NULL CHECK (length(producer) <= 200),
  ADD COLUMN delivery_scope           TEXT NULL CHECK (delivery_scope IN ('domestic', 'international')),
  ADD COLUMN delivery_basis_code      TEXT NULL REFERENCES catalog_delivery_basis (basis_code),
  ADD COLUMN delivery_country         TEXT NULL CHECK (length(delivery_country) <= 100),
  ADD COLUMN delivery_province        TEXT NULL CHECK (length(delivery_province) <= 100),
  ADD COLUMN delivery_city            TEXT NULL CHECK (length(delivery_city) <= 100),
  ADD COLUMN delivery_location        TEXT NULL CHECK (length(delivery_location) <= 500),
  ADD COLUMN delivery_start           DATE NULL,
  ADD COLUMN delivery_end             DATE NULL,
  ADD COLUMN partial_delivery_allowed BOOLEAN NULL,
  ADD COLUMN inspection_requirements  TEXT NULL CHECK (length(inspection_requirements) <= 2000),
  ADD COLUMN quality_certificates     TEXT NULL CHECK (length(quality_certificates) <= 2000),
  ADD COLUMN goods_payment_terms      TEXT NULL CHECK (length(goods_payment_terms) <= 2000),
  ADD CONSTRAINT opportunity_delivery_window_chk
    CHECK (delivery_start IS NULL OR delivery_end IS NULL OR delivery_end >= delivery_start);
CREATE INDEX opportunity_category_idx ON opportunity (category_id) WHERE category_id IS NOT NULL;

-- Product, specification and commercial terms are locked at publication. Only `Draft` rows are
-- edited; submission binds the template version and writes the snapshot in the same update.
CREATE FUNCTION opportunity_terms_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state NOT IN ('Draft', 'Pending approval') AND (
       NEW.category_id IS DISTINCT FROM OLD.category_id
    OR NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.template_version_id IS DISTINCT FROM OLD.template_version_id
    OR NEW.specification_values IS DISTINCT FROM OLD.specification_values
    OR NEW.specification_snapshot IS DISTINCT FROM OLD.specification_snapshot
    OR NEW.document_requirements IS DISTINCT FROM OLD.document_requirements
    OR NEW.packaging_code IS DISTINCT FROM OLD.packaging_code
    OR NEW.standard_reference IS DISTINCT FROM OLD.standard_reference
    OR NEW.producer IS DISTINCT FROM OLD.producer
    OR NEW.delivery_scope IS DISTINCT FROM OLD.delivery_scope
    OR NEW.delivery_basis_code IS DISTINCT FROM OLD.delivery_basis_code
    OR NEW.delivery_country IS DISTINCT FROM OLD.delivery_country
    OR NEW.delivery_province IS DISTINCT FROM OLD.delivery_province
    OR NEW.delivery_city IS DISTINCT FROM OLD.delivery_city
    OR NEW.delivery_location IS DISTINCT FROM OLD.delivery_location
    OR NEW.delivery_start IS DISTINCT FROM OLD.delivery_start
    OR NEW.delivery_end IS DISTINCT FROM OLD.delivery_end
    OR NEW.partial_delivery_allowed IS DISTINCT FROM OLD.partial_delivery_allowed
    OR NEW.inspection_requirements IS DISTINCT FROM OLD.inspection_requirements
    OR NEW.quality_certificates IS DISTINCT FROM OLD.quality_certificates
    OR NEW.goods_payment_terms IS DISTINCT FROM OLD.goods_payment_terms) THEN
    RAISE EXCEPTION 'product, specification and commercial terms are locked at publication (D-146, D-147)'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER opportunity_terms_guard_trg BEFORE UPDATE ON opportunity
  FOR EACH ROW EXECUTE FUNCTION opportunity_terms_guard();

-- ---------------------------------------------------------------------------------------
-- Documents (D-148, D-086)
-- ---------------------------------------------------------------------------------------

-- One stored file. The object key is random and carries no name; the file name is data, never a path.
CREATE TABLE document (
  document_id            UUID PRIMARY KEY,
  storage_key            TEXT NOT NULL UNIQUE,
  original_filename      TEXT NOT NULL CHECK (length(original_filename) BETWEEN 1 AND 200),
  content_type           TEXT NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes             BIGINT NOT NULL CHECK (size_bytes > 0),
  sha256                 TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- `pending` and `failed` are quarantine: the file is stored but never released.
  scan_status            TEXT NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending', 'clean', 'infected', 'failed')),
  scan_attempts          INTEGER NOT NULL DEFAULT 0,
  scanned_at             TIMESTAMPTZ NULL,
  uploaded_by_account_id UUID NOT NULL,
  uploaded_by_party_id   UUID NOT NULL,
  uploaded_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX document_scan_idx ON document (scan_status, uploaded_at) WHERE scan_status IN ('pending', 'failed');

CREATE FUNCTION document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'document rows are never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.storage_key IS DISTINCT FROM OLD.storage_key OR NEW.sha256 IS DISTINCT FROM OLD.sha256
     OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes OR NEW.content_type IS DISTINCT FROM OLD.content_type
     OR NEW.original_filename IS DISTINCT FROM OLD.original_filename
     OR NEW.uploaded_by_party_id IS DISTINCT FROM OLD.uploaded_by_party_id THEN
    RAISE EXCEPTION 'a stored document version is immutable (D-148)' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.scan_status IN ('clean', 'infected') AND NEW.scan_status IS DISTINCT FROM OLD.scan_status THEN
    RAISE EXCEPTION 'a final scan verdict is not changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER document_guard_trg BEFORE UPDATE OR DELETE ON document
  FOR EACH ROW EXECUTE FUNCTION document_guard();

-- A document attached to an opportunity, either by the organizer (`opportunity`) or by one
-- participant as compliance evidence for an offer (`offer`).
CREATE TABLE opportunity_document (
  opportunity_document_id UUID PRIMARY KEY,
  opportunity_id          UUID NOT NULL REFERENCES opportunity (opportunity_id),
  document_id             UUID NOT NULL REFERENCES document (document_id),
  kind                    TEXT NOT NULL CHECK (kind IN ('opportunity', 'offer')),
  requirement_key         TEXT NULL CHECK (requirement_key ~ '^[a-z][a-z0-9_]{0,59}$'),
  title                   TEXT NULL CHECK (length(title) <= 200),
  owner_party_id          UUID NOT NULL,
  -- Human content review (anonymity, D-113), separate from the automated scan.
  review_status           TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected')),
  review_reason           TEXT NULL CHECK (length(review_reason) <= 2000),
  reviewed_by             TEXT NULL,
  reviewed_at             TIMESTAMPTZ NULL,
  inherited_from          UUID NULL REFERENCES opportunity_document (opportunity_document_id),
  removed_at              TIMESTAMPTZ NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (opportunity_id, document_id, kind)
);
CREATE INDEX opportunity_document_idx ON opportunity_document (opportunity_id, kind, owner_party_id) WHERE removed_at IS NULL;

-- Every authorized download request, written before any content is released (D-117).
CREATE TABLE document_access_log (
  access_id               UUID PRIMARY KEY,
  opportunity_document_id UUID NOT NULL REFERENCES opportunity_document (opportunity_document_id),
  actor_type              TEXT NOT NULL CHECK (actor_type IN ('party', 'admin')),
  actor_id                TEXT NOT NULL,
  correlation_id          TEXT NULL,
  expires_at              TIMESTAMPTZ NULL,
  occurred_at             TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX document_access_log_idx ON document_access_log (opportunity_document_id, occurred_at);
CREATE TRIGGER document_access_log_append_only BEFORE UPDATE OR DELETE ON document_access_log
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- A participant's declared compliance with the participant requirements of one opportunity.
CREATE TABLE participant_compliance (
  opportunity_id UUID NOT NULL REFERENCES opportunity (opportunity_id),
  party_id       UUID NOT NULL,
  declared       JSONB NOT NULL DEFAULT '{}'::jsonb,
  complete       BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (opportunity_id, party_id)
);
