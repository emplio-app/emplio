CREATE TABLE "made_file_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid,
	"version" integer NOT NULL,
	"url" text NOT NULL,
	"preview_url" text,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "made_file_versions" ADD CONSTRAINT "made_file_versions_file_id_made_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."made_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "made_file_versions_file_id_version_index" ON "made_file_versions" USING btree ("file_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "made_file_versions_url_index" ON "made_file_versions" USING btree ("url");--> statement-breakpoint
-- the newest version of each file made so far; older ones from before this weren't tracked and stay as they are
INSERT INTO "made_file_versions" ("file_id", "version", "url", "preview_url", "size", "created_at")
SELECT "id", "version", "url", "preview_url", "size", "updated_at" FROM "made_files" WHERE "source" = 'made';