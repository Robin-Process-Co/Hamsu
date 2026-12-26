-- Read-only report of active offers that stand under partial-acceptance terms
-- (Decisions D-245, D-246): the participant did not ask for the whole quantity only, or stated a
-- smallest acceptable quantity.
--
-- Run against the `competition` database. The transaction is READ ONLY: it changes no row, and no
-- competition or offer is moved to another rule version by it. The output holds opportunity and
-- offer identifiers, rule versions and quantities only; no party or account identifier.
--
-- How such offers are treated is an open owner question (OD-048). The report identifies them.
BEGIN TRANSACTION READ ONLY;

SELECT c.opportunity_id,
       c.phase,
       c.rule_version,
       c.divisible,
       o.offer_id,
       v.version_no,
       v.quantity::text                AS offered_quantity,
       v.all_or_nothing,
       v.min_acceptable_quantity::text AS minimum_acceptable_quantity
  FROM offer o
  JOIN offer_version v ON v.offer_version_id = o.current_offer_version_id
  JOIN competition_opportunity c ON c.opportunity_id = o.opportunity_id
 WHERE o.status = 'active'
   AND c.divisible
   AND (NOT v.all_or_nothing OR v.min_acceptable_quantity IS NOT NULL)
 ORDER BY c.phase, c.opportunity_id, v.registration_number;

ROLLBACK;
