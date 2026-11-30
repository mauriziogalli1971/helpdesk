-- Deleting a user now unassigns their tickets (services/users.ts softDeleteUser).
-- Clean up tickets still assigned to users deleted before that change.
UPDATE "ticket"
SET "assigneeId" = NULL
WHERE "assigneeId" IN (SELECT "id" FROM "user" WHERE "deletedAt" IS NOT NULL);
