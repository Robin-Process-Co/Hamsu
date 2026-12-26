-- Read-only report of opportunities whose quantities do not meet the quantity step rules
-- (Decisions D-235, D-244, D-245, D-246; technical determination TD-028).
--
-- Run against the `opportunity` database. The transaction is READ ONLY: it changes no row, and the
-- report never proposes a corrected value (quantities are not rounded for anyone). The output holds
-- opportunity identifiers, states and quantities only; no party, account or document data.
--
-- What D-246 does with a row depends on its state: a Draft or Pending approval row is corrected by
-- its organizer before approval; a Published or Active row is reported and keeps its rules; closed
-- and cancelled rows are history and stay as they are.
BEGIN TRANSACTION READ ONLY;

SELECT opportunity_id,
       state,
       rule_version,
       is_remainder,
       qcap::text                    AS quantity_cap,
       qmin::text                    AS minimum_offer_quantity,
       quantity_step::text           AS quantity_step,
       min_allocation_quantity::text AS minimum_per_winner,
       min_total_allocation::text    AS minimum_total_allocation,
       concat_ws(',',
         CASE WHEN mod(qcap, quantity_step) <> 0 THEN 'quantity_cap_not_a_multiple' END,
         CASE WHEN mod(qmin, quantity_step) <> 0 THEN 'minimum_offer_quantity_not_a_multiple' END,
         CASE WHEN mod(min_allocation_quantity, quantity_step) <> 0 THEN 'minimum_per_winner_not_a_multiple' END,
         CASE WHEN mod(min_total_allocation, quantity_step) <> 0 THEN 'minimum_total_allocation_not_a_multiple' END,
         -- TD-028: under full-offer allocation the minimum per winner is the minimum offer quantity.
         CASE WHEN min_allocation_quantity IS NOT NULL AND min_allocation_quantity <> qmin
              THEN 'minimum_per_winner_differs_from_minimum_offer_quantity' END
       ) AS findings
  FROM opportunity
 WHERE quantity_step IS NOT NULL AND quantity_step > 0 AND qmin IS NOT NULL AND qcap IS NOT NULL
   AND (mod(qcap, quantity_step) <> 0
     OR mod(qmin, quantity_step) <> 0
     OR mod(min_allocation_quantity, quantity_step) <> 0
     OR mod(min_total_allocation, quantity_step) <> 0
     OR (min_allocation_quantity IS NOT NULL AND min_allocation_quantity <> qmin))
 ORDER BY state, created_at;

ROLLBACK;
