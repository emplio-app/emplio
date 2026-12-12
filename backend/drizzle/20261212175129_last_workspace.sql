ALTER TABLE "users" ADD COLUMN "last_workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_last_workspace_id_workspaces_id_fk" FOREIGN KEY ("last_workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- everyone starts where their newest sign-in had them
UPDATE "users" SET "last_workspace_id" = s."workspace_id" FROM (SELECT DISTINCT ON ("user_id") "user_id", "workspace_id" FROM "sessions" WHERE "workspace_id" IS NOT NULL ORDER BY "user_id", "created_at" DESC) s WHERE s."user_id" = "users"."id";