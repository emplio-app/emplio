ALTER TABLE "tasks" ADD COLUMN "summary" text;--> statement-breakpoint
-- recent automation runs that failed become tasks too, waiting on a look; finished ones were already reported in
-- the main chat
INSERT INTO "tasks" ("workspace_id", "title", "notes", "status", "waiting_on", "agent", "requester_id", "work_conversation_id", "created_at", "updated_at")
SELECT r."workspace_id", left(initcap(replace(r."name", '-', ' ')), 300), a."prompt",
  'waiting', left(coalesce(r."error", 'it failed'), 300),
  a."agent", c."user_id", r."conversation_id", r."started_at", coalesce(r."finished_at", r."started_at")
FROM "automation_runs" r JOIN "conversations" c ON c."id" = r."conversation_id" LEFT JOIN "automations" a ON a."id" = r."automation_id"
WHERE NOT r."test" AND r."started_at" >= now() - interval '3 days' AND r."status" = 'failed'
  AND NOT EXISTS (SELECT 1 FROM "tasks" t WHERE t."work_conversation_id" = r."conversation_id");
