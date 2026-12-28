-- ============================================================
-- Automatic audience tags: "New customer" and "Interested but not
-- purchased".
--
-- Staff never tag these by hand. A scheduled job (see
-- scripts/schedule-cron.sql) calls refresh_audience_tags(), which reads
-- each contact's WhatsApp history and purchases and sets the tags:
--
--   New customer                  no purchase on record, first message
--                                 within the last 30 days, and messaged
--                                 on only ONE day so far.
--   Interested but not purchased  no purchase on record and messaged us
--                                 on 2 or more different days.
--
-- A contact is in at most one of the two. They move on their own:
-- New -> Interested when they message again on another day -> neither
-- once they buy (the purchase import adds the purchase). A contact who
-- messaged once, more than 30 days ago, is in neither group.
--
-- The tags are ordinary rows in `tags` / `contact_tags`, so they show in
-- the inbox contact panel and can be used as the audience of a broadcast
-- ("Target contacts with specific tags"). Only these two tags are managed
-- here: other tags are never touched. If a tag with the same name already
-- exists in the account it is reused, and from then on its membership is
-- kept in step automatically.
-- ============================================================

CREATE OR REPLACE FUNCTION public.refresh_audience_tags(
  p_account_id UUID DEFAULT NULL,
  p_new_days INTEGER DEFAULT 30,
  p_interested_min_days INTEGER DEFAULT 2
)
RETURNS TABLE (account_id UUID, new_customers INTEGER, interested INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acc RECORD;
  v_new_tag UUID;
  v_interested_tag UUID;
BEGIN
  FOR acc IN
    SELECT a.id, a.owner_user_id
    FROM accounts a
    WHERE p_account_id IS NULL OR a.id = p_account_id
  LOOP
    -- Find or create the two tags for this account.
    SELECT t.id INTO v_new_tag FROM tags t
      WHERE t.account_id = acc.id AND lower(t.name) = 'new customer'
      ORDER BY t.created_at LIMIT 1;
    IF v_new_tag IS NULL THEN
      INSERT INTO tags (user_id, account_id, name, color)
      VALUES (acc.owner_user_id, acc.id, 'New customer', '#22c55e')
      RETURNING id INTO v_new_tag;
    END IF;

    SELECT t.id INTO v_interested_tag FROM tags t
      WHERE t.account_id = acc.id AND lower(t.name) = 'interested but not purchased'
      ORDER BY t.created_at LIMIT 1;
    IF v_interested_tag IS NULL THEN
      INSERT INTO tags (user_id, account_id, name, color)
      VALUES (acc.owner_user_id, acc.id, 'Interested but not purchased', '#f59e0b')
      RETURNING id INTO v_interested_tag;
    END IF;

    -- Who belongs where, from the chat history and purchases. A "day" is
    -- an Indian calendar day, so a burst of messages in one evening is one.
    IF to_regclass('pg_temp._audience_target') IS NULL THEN
      CREATE TEMP TABLE _audience_target (
        contact_id UUID PRIMARY KEY,
        tag_id UUID NOT NULL
      ) ON COMMIT DROP;
    ELSE
      TRUNCATE _audience_target;
    END IF;

    INSERT INTO _audience_target (contact_id, tag_id)
    SELECT s.contact_id,
           CASE WHEN s.active_days >= p_interested_min_days
                THEN v_interested_tag ELSE v_new_tag END
    FROM (
      SELECT cv.contact_id,
             MIN(m.created_at) AS first_message_at,
             COUNT(DISTINCT (m.created_at AT TIME ZONE 'Asia/Kolkata')::date) AS active_days
      FROM conversations cv
      JOIN messages m ON m.conversation_id = cv.id
      WHERE cv.account_id = acc.id
        AND m.sender_type = 'customer'
      GROUP BY cv.contact_id
    ) s
    WHERE NOT EXISTS (
            SELECT 1 FROM purchases p WHERE p.contact_id = s.contact_id)
      AND NOT EXISTS (
            SELECT 1 FROM purchase_summary ps
            WHERE ps.contact_id = s.contact_id AND ps.total_orders > 0)
      AND (s.active_days >= p_interested_min_days
           OR s.first_message_at >= NOW() - make_interval(days => p_new_days));

    -- Remove the two tags from anyone who no longer qualifies (or moved
    -- to the other tag), then add the missing ones.
    DELETE FROM contact_tags ct
    WHERE ct.tag_id IN (v_new_tag, v_interested_tag)
      AND NOT EXISTS (
        SELECT 1 FROM _audience_target x
        WHERE x.contact_id = ct.contact_id AND x.tag_id = ct.tag_id);

    INSERT INTO contact_tags (contact_id, tag_id)
    SELECT x.contact_id, x.tag_id FROM _audience_target x
    ON CONFLICT (contact_id, tag_id) DO NOTHING;

    account_id := acc.id;
    new_customers := (SELECT COUNT(*) FROM _audience_target WHERE tag_id = v_new_tag);
    interested := (SELECT COUNT(*) FROM _audience_target WHERE tag_id = v_interested_tag);
    RETURN NEXT;
  END LOOP;
END;
$$;

-- Runs from the scheduled job (as the database owner) and from the
-- service role. Never from a signed-in user: it reads every contact.
REVOKE ALL ON FUNCTION public.refresh_audience_tags(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_audience_tags(UUID, INTEGER, INTEGER) TO service_role;
