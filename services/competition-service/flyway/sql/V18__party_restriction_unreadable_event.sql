-- An event about a party restriction that this service could not read says that something changed
-- and not what. From then on the copy counts as unknown until a comparison with identity's snapshot
-- that began afterwards has succeeded. Forward-only and additive.

ALTER TABLE party_restriction_sync ADD COLUMN unreadable_event_at TIMESTAMPTZ NULL;
