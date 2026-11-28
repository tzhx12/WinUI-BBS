ALTER TABLE posts ADD COLUMN IF NOT EXISTS search_text TEXT NOT NULL DEFAULT '';

UPDATE posts
SET search_text = title || ' ' || body::text
WHERE search_text = '';

CREATE OR REPLACE FUNCTION sync_post_search_text() RETURNS TRIGGER AS $$
BEGIN
  NEW.search_text := COALESCE(NEW.title, '') || ' ' || COALESCE(NEW.body::text, '');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS posts_sync_search_text ON posts;
CREATE TRIGGER posts_sync_search_text
BEFORE INSERT OR UPDATE OF title, body ON posts
FOR EACH ROW EXECUTE FUNCTION sync_post_search_text();

DO $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('forum-migration-pg-trgm'));
  CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;
EXCEPTION
  WHEN insufficient_privilege OR feature_not_supported OR undefined_file OR duplicate_object OR unique_violation THEN
    NULL;
END $$;

DO $$
DECLARE
  ext_schema TEXT;
BEGIN
  SELECT n.nspname INTO ext_schema
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm';

  IF ext_schema IS NOT NULL THEN
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS idx_posts_search_text_trgm ON posts USING GIN (search_text %I.gin_trgm_ops) WHERE status = ''published'' AND deleted_at IS NULL',
      ext_schema
    );
  END IF;
END $$;
