-- The previous DD/MM/YYYY parser matched the first two digits of a four-digit
-- year. Imports made on 2026-08-10 therefore stored 2026 as 2020.
update public.transactions
set occurred_at = occurred_at + interval '6 years',
    metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
      'date_repaired_at', now(),
      'date_repair', 'ddmmyyyy_year_parser_2026'
    ),
    updated_at = now()
where metadata->>'registered_via' = 'bank_import'
  and extract(year from occurred_at) = 2020
  and created_at >= timestamptz '2026-08-10 00:00:00-03'
  and created_at < timestamptz '2026-08-11 00:00:00-03';
