-- ============================================================
-- 045_contact_source.sql — where each customer came from.
--
-- customer_acquisition (035) already keeps every touch. This adds the
-- one answer the CRM needs on the contact itself, so the Contacts list
-- can show and filter by it without joining touch history:
--
--   contacts.source             first known source key, for example
--                               'pradeep_jewellers_app', 'instagram',
--                               'walk_in', 'referral'. NULL = unknown.
--   source_links                the account's own (ref:CODE) link codes.
--   contacts.source_prompted_at when the bot asked "How did you hear
--                               about us?" (it asks once).
--
-- Also adds an optional source filter to filter_contacts_by_tags.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS source TEXT,
  ADD COLUMN IF NOT EXISTS source_prompted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_contacts_account_source
  ON contacts (account_id, source);

-- Backfill from the earliest recorded touch.
UPDATE contacts c
SET source = fa.source
FROM (
  SELECT DISTINCT ON (customer_id) customer_id, source
  FROM customer_acquisition
  WHERE is_first_touch
  ORDER BY customer_id, captured_at
) fa
WHERE fa.customer_id = c.id
  AND c.source IS NULL;

-- Reference codes for links and QR codes ("(ref:IG)" in the pre-filled
-- first message). The built-in codes live in code; these are the account's
-- own, created in Settings → Marketing & alerts → Source links.
CREATE TABLE IF NOT EXISTS source_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (code ~ '^[A-Z0-9_-]{2,24}$'),
  source TEXT NOT NULL CHECK (btrim(source) <> ''),
  label TEXT NOT NULL CHECK (btrim(label) <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, code)
);

ALTER TABLE source_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS source_links_select ON source_links;
DROP POLICY IF EXISTS source_links_modify ON source_links;
CREATE POLICY source_links_select ON source_links
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY source_links_modify ON source_links
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- Replace the 4-argument version with one that also takes a source.
DROP FUNCTION IF EXISTS public.filter_contacts_by_tags(UUID[], TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0,
  p_source TEXT DEFAULT NULL
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
      AND (
        p_source IS NULL
        OR (p_source = '__unknown' AND c.source IS NULL)
        OR c.source = p_source
      )
  ),
  page AS (
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) TO authenticated;
