-- After V10 on an empty invoice table (Decision D-180): the numbering fields are mandatory, the
-- text is generated, uniqueness and the guards exist, and nothing was numbered or counted.
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_name = 'invoice' AND column_name IN ('number_year', 'number_seq') AND is_nullable = 'NO') <> 2 THEN
    RAISE EXCEPTION 'the numbering fields of invoice must be NOT NULL';
  END IF;
  IF (SELECT is_generated FROM information_schema.columns WHERE table_name = 'invoice' AND column_name = 'invoice_number') <> 'ALWAYS' THEN
    RAISE EXCEPTION 'invoice_number must be a generated column';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'invoice'::regclass AND contype = 'u'
        AND conname IN ('invoice_number_parts_key', 'invoice_number_key')) <> 2 THEN
    RAISE EXCEPTION 'invoice numbers must be unique in the database';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND tgname IN
        ('invoice_number_insert_trg', 'invoice_number_update_trg', 'invoice_number_counter_insert_trg',
         'invoice_number_counter_update_trg', 'invoice_number_counter_delete_trg', 'invoice_number_counter_truncate_trg',
         'invoice_number_counter_issued_trg')) <> 7 THEN
    RAISE EXCEPTION 'the numbering guards must exist and be enabled';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgname = 'invoice_number_counter_issued_trg' AND tgdeferrable AND tginitdeferred) <> 1 THEN
    RAISE EXCEPTION 'the issued-number check must run at commit';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'invoice_number%' AND prosecdef) THEN
    RAISE EXCEPTION 'no numbering function may run with its owner''s privileges';
  END IF;
  IF (SELECT count(*) FROM invoice) <> 0 OR (SELECT count(*) FROM invoice_number_counter) <> 0 THEN
    RAISE EXCEPTION 'V10 must not create invoices or take numbers';
  END IF;
END $$;
SELECT 'v10 verified';
