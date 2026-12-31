ALTER TABLE "approvals" ADD COLUMN "how" jsonb;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "passed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "untold" jsonb;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "reminded_at" timestamp with time zone;