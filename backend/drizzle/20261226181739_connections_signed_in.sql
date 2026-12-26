ALTER TABLE "connections" ADD COLUMN "signed_in_at" timestamp with time zone;--> statement-breakpoint
UPDATE "connections" SET "signed_in_at" = "created_at" WHERE "label" IS NOT NULL;
