-- Who may publish a message text (D-352). One-person is the default: the Super Admin alone
-- suffices; every other operator still needs a different publisher. Only the Super Admin
-- changes the mode.
CREATE TABLE template_publication_setting (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  two_person BOOLEAN NOT NULL DEFAULT FALSE,
  row_version INT NOT NULL DEFAULT 1,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO template_publication_setting DEFAULT VALUES;
