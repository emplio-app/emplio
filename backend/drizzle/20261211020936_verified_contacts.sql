ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "phone_verified_at" timestamp with time zone;--> statement-breakpoint
-- Everyone signed in with their email so far: confirmed. No number was ever texted a code: none confirmed.
UPDATE "users" SET "email_verified_at" = "created_at";
