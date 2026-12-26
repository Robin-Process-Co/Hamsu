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

-- Opportunities that stand in the way of publishing a rule version with full-offer allocation
-- (TD-027): one bound to an earlier version that has not started yet would take the new version at
-- its start (D-069), and one whose competition can still end with a remaining quantity would
-- publish an automatic remainder under the version published at that moment. The list must be
-- empty immediately before `competition-v2` is published.
--
-- A parent that is already 'Closed, allocated' can still receive its remainder: the request comes
-- from competition-service as an event after the closing, and a request that found the
-- configuration unavailable waits as a pending job. Such a parent is listed while it has no child
-- and no recorded reason for not publishing one. Whether a remainder was requested for it at all
-- is known only in the `competition` database (`partial-terms-offers-report.sql`, second list):
-- a closed parent listed here with no requested remainder there is not a blocker.
SELECT o.opportunity_id,
       o.state,
       o.rule_version,
       o.start_time,
       o.end_time,
       CASE WHEN o.state = 'Published' THEN 'not_started_under_an_earlier_version'
            WHEN o.state <> 'Closed, allocated' THEN 'can_still_publish_an_automatic_remainder'
            WHEN EXISTS (SELECT 1 FROM scheduled_job j
                          WHERE j.job_type = 'opportunity_remainder' AND j.aggregate_id = o.opportunity_id
                            AND j.status IN ('pending', 'leased'))
              THEN 'remainder_waiting_to_be_published'
            ELSE 'closed_without_a_recorded_remainder_outcome_check_the_competition_report' END AS finding
  FROM opportunity o
 WHERE o.rule_version IS DISTINCT FROM 'competition-v2'
   AND (o.state = 'Published'
     OR (o.state IN ('Active', 'Ended', 'Allocating', 'Closed, allocated')
         AND o.divisible AND o.automatic_extension_enabled AND NOT o.is_remainder
         AND NOT EXISTS (SELECT 1 FROM opportunity child WHERE child.parent_opportunity_id = o.opportunity_id)
         AND NOT EXISTS (SELECT 1 FROM opportunity_state_history h
                          WHERE h.opportunity_id = o.opportunity_id AND h.reason LIKE 'remainder_not_published:%')))
 ORDER BY o.state, o.start_time;

ROLLBACK;
