CREATE TABLE "saved_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid,
	"shared" boolean DEFAULT false NOT NULL,
	"name" text NOT NULL,
	"hint" text DEFAULT '' NOT NULL,
	"brief" text NOT NULL,
	"group" text,
	"for_client" boolean DEFAULT true NOT NULL,
	"inputs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skills" text[] DEFAULT '{}' NOT NULL,
	"ready_made" text,
	"removed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "job" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "job" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "files" jsonb;--> statement-breakpoint
ALTER TABLE "saved_jobs" ADD CONSTRAINT "saved_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_jobs" ADD CONSTRAINT "saved_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "saved_jobs_workspace_id_index" ON "saved_jobs" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_jobs_workspace_id_ready_made_index" ON "saved_jobs" USING btree ("workspace_id","ready_made");