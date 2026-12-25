CREATE TABLE "code_sessions" (
	"conversation_id" uuid PRIMARY KEY NOT NULL,
	"kept" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "code_sessions" ADD CONSTRAINT "code_sessions_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;