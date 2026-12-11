-- A number that already messages Emplio on WhatsApp from the account it's saved on was proven by WhatsApp: confirmed,
-- so it signs in by phone (and the channels keep knowing it) instead of looking like someone new.
UPDATE "users" u SET "phone_verified_at" = now()
FROM "channel_links" c
WHERE c."channel" = 'whatsapp' AND c."user_id" = u."id" AND c."address" = u."phone" AND u."phone_verified_at" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "users" o WHERE o."phone" = u."phone" AND o."id" <> u."id" AND o."phone_verified_at" IS NOT NULL);
