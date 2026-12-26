CREATE TABLE "job_tools" (
	"workspace_id" uuid NOT NULL,
	"job" text NOT NULL,
	"tools" text[] DEFAULT '{}' NOT NULL,
	"learned" text,
	"broken" text[] DEFAULT '{}' NOT NULL,
	"learning_in" uuid,
	"learning_at" timestamp with time zone,
	CONSTRAINT "job_tools_workspace_id_job_pk" PRIMARY KEY("workspace_id","job")
);
--> statement-breakpoint
ALTER TABLE "job_tools" ADD CONSTRAINT "job_tools_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;