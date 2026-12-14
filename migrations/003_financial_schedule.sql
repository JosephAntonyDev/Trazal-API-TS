-- Reuse the v2 date checks without weakening existing documents.
ALTER FUNCTION work_document_has_valid_schedule(jsonb) RENAME TO work_document_has_valid_schedule_v2;

CREATE FUNCTION work_document_has_valid_schedule(document jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN document->>'schemaVersion' = '3' THEN
    jsonb_typeof(document->'incomes') IS NOT DISTINCT FROM 'array'
    AND jsonb_typeof(document->'moneyPlan') IS NOT DISTINCT FROM 'array'
    AND work_document_has_valid_schedule_v2(jsonb_set(document, '{schemaVersion}', '2'::jsonb))
  ELSE work_document_has_valid_schedule_v2(document) END
$$;

ALTER TABLE works DROP CONSTRAINT works_document_schedule_check,
  ADD CONSTRAINT works_document_schedule_check CHECK (work_document_has_valid_schedule(document));
INSERT INTO schema_migrations(version) VALUES(3);
