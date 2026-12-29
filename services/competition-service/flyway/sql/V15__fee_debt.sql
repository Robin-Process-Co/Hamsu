-- Decision D-289 (with D-282, D-288, TD-039, TD-048): the platform-fee debt of one liable party of one
-- allocation, recorded when the transaction is established. Forward-only and additive: no existing
-- row is read or changed, and nothing is recorded by this migration.
--
-- A debt carries no amount: the amount stays with the invoice, or with the invoice obligation while
-- invoice issuance is disabled (D-205, TD-043). The debt says who owes, until when, and whether it
-- is still open. Whether it is overdue is never stored; the reader compares `due_at` with its clock.
CREATE TABLE fee_debt (
  debt_id            UUID PRIMARY KEY,
  allocation_id      UUID NOT NULL REFERENCES allocation (allocation_id),
  liable_party_id    UUID NOT NULL,
  liable_side        TEXT NOT NULL CHECK (liable_side IN ('organizer', 'winning_participant')),
  -- When the transaction was established, as stated by the caller that recorded it.
  established_at     TIMESTAMPTZ NOT NULL,
  -- Rises by one with every change of the debt. A reader keeps the highest one it has seen.
  revision           BIGINT NOT NULL CHECK (revision > 0),
  -- Null only while the restriction is paused.
  due_at             TIMESTAMPTZ NULL,
  restriction_paused BOOLEAN NOT NULL,
  closed_as          TEXT NULL CHECK (closed_as IN ('settled', 'cancelled')),
  closed_at          TIMESTAMPTZ NULL,
  -- Time of the current revision.
  occurred_at        TIMESTAMPTZ NOT NULL,
  UNIQUE (allocation_id, liable_side),
  UNIQUE (allocation_id, liable_party_id),
  CONSTRAINT fee_debt_closed_check CHECK ((closed_as IS NULL) = (closed_at IS NULL)),
  CONSTRAINT fee_debt_due_check CHECK (restriction_paused OR due_at IS NOT NULL)
);

-- Every revision of every debt, in order. Rows are only added. The snapshot read answers from here,
-- so that all pages of one snapshot show the same instant.
CREATE TABLE fee_debt_revision (
  debt_id            UUID NOT NULL REFERENCES fee_debt (debt_id),
  revision           BIGINT NOT NULL CHECK (revision > 0),
  cause              TEXT NOT NULL CHECK (cause IN ('transaction_established', 'payment_confirmed', 'confirmation_withdrawn')),
  due_at             TIMESTAMPTZ NULL,
  restriction_paused BOOLEAN NOT NULL,
  closed_as          TEXT NULL CHECK (closed_as IN ('settled', 'cancelled')),
  closed_at          TIMESTAMPTZ NULL,
  occurred_at        TIMESTAMPTZ NOT NULL,
  -- The event that led to this revision, when there was one.
  source_event_id    UUID NULL,
  PRIMARY KEY (debt_id, revision),
  CHECK ((closed_as IS NULL) = (closed_at IS NULL)),
  CHECK (restriction_paused OR due_at IS NOT NULL)
);
CREATE INDEX fee_debt_revision_time_idx ON fee_debt_revision (occurred_at);

-- The current revision of a debt always has its row in the history, which is what the snapshot
-- reads. Checked at commit, so the debt and its history row are written in either order.
ALTER TABLE fee_debt ADD CONSTRAINT fee_debt_current_revision_fk
  FOREIGN KEY (debt_id, revision) REFERENCES fee_debt_revision (debt_id, revision) DEFERRABLE INITIALLY DEFERRED;

-- Guards, in the manner of V11 and V13: they run with the caller's own rights.
-- A debt is never removed. Who owes, for which allocation and since when never changes. Every
-- change is exactly the next revision and is not dated before the one it replaces. A cancelled
-- debt is final; a settled one can open again (a withdrawn payment confirmation, D-177).
CREATE FUNCTION fee_debt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a fee debt cannot be removed (%)', OLD.debt_id USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 OR NEW.closed_as IS NOT NULL THEN
      RAISE EXCEPTION 'a fee debt is recorded open, at revision 1 (%)', NEW.debt_id USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.debt_id, NEW.allocation_id, NEW.liable_party_id, NEW.liable_side, NEW.established_at)
     IS DISTINCT FROM
     (OLD.debt_id, OLD.allocation_id, OLD.liable_party_id, OLD.liable_side, OLD.established_at) THEN
    RAISE EXCEPTION 'the party, allocation and establishment of a fee debt cannot change (%)', OLD.debt_id USING ERRCODE = 'P0001';
  END IF;
  IF OLD.closed_as = 'cancelled' THEN
    RAISE EXCEPTION 'a cancelled fee debt cannot change (%)', OLD.debt_id USING ERRCODE = 'P0001';
  END IF;
  IF NEW.revision <> OLD.revision + 1 OR NEW.occurred_at < OLD.occurred_at THEN
    RAISE EXCEPTION 'a fee debt changes only by its next revision (%)', OLD.debt_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER fee_debt_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON fee_debt
  FOR EACH ROW EXECUTE FUNCTION fee_debt_guard();
CREATE TRIGGER fee_debt_no_truncate BEFORE TRUNCATE ON fee_debt
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();

CREATE FUNCTION fee_debt_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the history of a fee debt cannot be changed or removed' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER fee_debt_revision_guard_trg BEFORE UPDATE OR DELETE ON fee_debt_revision
  FOR EACH ROW EXECUTE FUNCTION fee_debt_revision_guard();
CREATE TRIGGER fee_debt_revision_no_truncate BEFORE TRUNCATE ON fee_debt_revision
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
