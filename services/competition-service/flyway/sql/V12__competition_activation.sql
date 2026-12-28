-- Determination TD-014: offers and automatic bids are admitted only after `opportunity.activated`
-- has been received. The time stated by that event is kept here; NULL means not activated.
-- Additive. Existing rows keep NULL and admit nothing until their activation arrives: no
-- activation time is estimated for them.
ALTER TABLE competition_opportunity ADD COLUMN activated_at TIMESTAMPTZ NULL;
