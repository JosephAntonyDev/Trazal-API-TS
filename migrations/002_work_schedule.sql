CREATE FUNCTION work_document_has_valid_schedule(document jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT CASE
    WHEN document->>'schemaVersion' = '1' THEN true
    WHEN document->>'schemaVersion' = '2'
      AND jsonb_typeof(document->'work') = 'object'
      AND jsonb_typeof(document->'concepts') = 'array'
      AND jsonb_typeof(document #> '{work,startDate}') = 'string'
      AND jsonb_typeof(document #> '{work,endDate}') = 'string'
      AND (document #>> '{work,startDate}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND (document #>> '{work,endDate}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND (document #>> '{work,startDate}') <= (document #>> '{work,endDate}')
    THEN NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(document->'concepts') AS concept(value)
      WHERE jsonb_typeof(value->'plannedStartDate') IS DISTINCT FROM 'string'
        OR jsonb_typeof(value->'plannedEndDate') IS DISTINCT FROM 'string'
        OR (value->>'plannedStartDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        OR (value->>'plannedEndDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        OR (value->>'plannedStartDate') > (value->>'plannedEndDate')
        OR (value->>'plannedStartDate') < (document #>> '{work,startDate}')
        OR (value->>'plannedEndDate') > (document #>> '{work,endDate}')
    )
    ELSE false
  END
$$;

ALTER TABLE works
  ADD CONSTRAINT works_document_schedule_check
  CHECK (work_document_has_valid_schedule(document));

INSERT INTO schema_migrations(version) VALUES(2);
