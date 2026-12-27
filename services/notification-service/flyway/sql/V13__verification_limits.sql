-- Issuance limits are counted per requesting account and per address (D-178).
CREATE INDEX contact_verification_account_idx ON contact_verification (requested_by, created_at DESC);
CREATE INDEX contact_verification_address_idx ON contact_verification (address_index, created_at DESC);
