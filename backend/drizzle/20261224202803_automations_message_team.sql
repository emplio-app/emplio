-- Automations that message the team now ask first (automations.ts MESSAGE_TEAM). The ones already on keep doing it.
UPDATE "automations" SET
  "actions" = CASE WHEN 'team.message' = ANY("actions") THEN "actions" ELSE array_append("actions", 'team.message') END,
  "allowed" = CASE WHEN 'team.message' = ANY("allowed") THEN "allowed" ELSE array_append("allowed", 'team.message') END
WHERE "enabled" AND "prompt" ~ '\mchannels(\s+|\.)send\M';
