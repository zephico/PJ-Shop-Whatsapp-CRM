-- ============================================================
-- The bot can now ask for the wedding anniversary right after a customer
-- shares their birthday. Adds the two conversation states it uses to the
-- allowed list on contacts.conversation_state:
--   AWAITING_ANNIVERSARY_CONSENT  "Share your anniversary too?" buttons shown
--   AWAITING_ANNIVERSARY          waiting for the date
-- ============================================================

ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_conversation_state_check;
ALTER TABLE contacts
  ADD CONSTRAINT contacts_conversation_state_check
    CHECK (
      conversation_state IS NULL OR
      conversation_state IN (
        'AWAITING_LANGUAGE_SELECTION',
        'MAIN_MENU',
        'BROWSING_JEWELLERY',
        'CUSTOM_JEWELLERY',
        'GOLD_RATE',
        'AWAITING_BIRTHDAY_CONSENT',
        'AWAITING_BIRTHDAY',
        'AWAITING_ANNIVERSARY_CONSENT',
        'AWAITING_ANNIVERSARY',
        'HUMAN_HANDOFF',
        'FLOW_COMPLETED'
      )
    );
