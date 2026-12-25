-- General customer support (Decision D-173). Identity verification cases stay in PG-identity.
-- The status values are candidates awaiting approval (proposals/T15-communications.md).
CREATE SEQUENCE customer_ticket_number;

CREATE TABLE customer_ticket (
  ticket_id UUID PRIMARY KEY,
  number BIGINT NOT NULL UNIQUE DEFAULT nextval('customer_ticket_number'),
  creator_account_id UUID NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('new', 'in_progress', 'waiting_for_customer', 'resolved', 'closed')),
  assignee_operator_id UUID NULL,
  client_key UUID NOT NULL,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (creator_account_id, client_key)
);
CREATE INDEX customer_ticket_creator_idx ON customer_ticket (creator_account_id, number DESC);
CREATE INDEX customer_ticket_queue_idx ON customer_ticket (assignee_operator_id, status, updated_at);

CREATE TABLE customer_ticket_message (
  message_id UUID PRIMARY KEY,
  ticket_id UUID NOT NULL REFERENCES customer_ticket (ticket_id),
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  author_kind TEXT NOT NULL CHECK (author_kind IN ('customer', 'operator')),
  author_id UUID NOT NULL,
  internal BOOLEAN NOT NULL DEFAULT FALSE,
  body TEXT NOT NULL,
  client_key UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (NOT internal OR author_kind = 'operator'),
  UNIQUE (ticket_id, author_id, client_key)
);
CREATE INDEX customer_ticket_message_order_idx ON customer_ticket_message (ticket_id, seq);
