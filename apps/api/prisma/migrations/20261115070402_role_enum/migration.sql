-- CreateEnum
CREATE TYPE "Role" AS ENUM ('admin', 'agent');

-- Convert the existing text column in place (no data loss).
UPDATE "user" SET "role" = 'agent' WHERE "role" IS NULL;
ALTER TABLE "user" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "user" ALTER COLUMN "role" TYPE "Role" USING "role"::"Role";
ALTER TABLE "user" ALTER COLUMN "role" SET DEFAULT 'agent';
ALTER TABLE "user" ALTER COLUMN "role" SET NOT NULL;
