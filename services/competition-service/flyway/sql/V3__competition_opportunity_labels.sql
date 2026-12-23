-- Display labels of the published opportunity, copied from `opportunity.published`
-- (data-models.md §4.10). They let offer and monitoring views name the opportunity
-- without reading PG-opportunity (Decision D-061). Never used by validation, scoring
-- or allocation. NULL for rows created before this migration.
ALTER TABLE competition_opportunity
  ADD COLUMN title         TEXT NULL,
  ADD COLUMN price_unit    TEXT NULL,
  ADD COLUMN quantity_unit TEXT NULL;
