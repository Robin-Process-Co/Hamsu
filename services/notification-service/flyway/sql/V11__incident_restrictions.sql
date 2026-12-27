-- What the publisher said it refuses, as received with the critical event (CFG §14.3).
-- NULL when the event carried no list.
ALTER TABLE incident ADD COLUMN restricted_operations TEXT[] NULL;
