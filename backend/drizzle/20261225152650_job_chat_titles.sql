-- A job's or task's own chat was called "Task: File GSTR-1", the same for every client: now "File GSTR-1, Sunrise Bakery"
UPDATE "conversations" c SET "title" = left(t."title" || coalesce(', ' || cl."name", ''), 80) FROM "tasks" t LEFT JOIN "clients" cl ON cl."id" = t."client_id" WHERE t."work_conversation_id" = c."id" AND c."kind" = 'background' AND c."title" LIKE 'Task: %';--> statement-breakpoint
UPDATE "conversations" SET "title" = substr("title", 7) WHERE "kind" = 'background' AND "title" LIKE 'Task: %';
