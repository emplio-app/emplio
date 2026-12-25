CREATE TABLE "page_people" (
	"workspace_id" uuid NOT NULL,
	"path" text NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "page_people_workspace_id_path_user_id_pk" PRIMARY KEY("workspace_id","path","user_id")
);
--> statement-breakpoint
ALTER TABLE "page_people" ADD CONSTRAINT "page_people_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_people" ADD CONSTRAINT "page_people_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;