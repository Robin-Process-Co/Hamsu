-- notification-service baseline placeholder (Flyway). Expand from data-models.md without inventing columns.
CREATE TABLE IF NOT EXISTS flyway_bootstrap_marker (
  id INT PRIMARY KEY DEFAULT 1,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
