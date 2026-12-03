ALTER TABLE "channel_links" ADD COLUMN "last_inbound_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channel_links" ADD COLUMN "held" jsonb;