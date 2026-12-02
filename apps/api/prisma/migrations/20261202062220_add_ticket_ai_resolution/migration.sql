-- CreateEnum
CREATE TYPE "AiResolution" AS ENUM ('pending', 'resolved', 'escalated');

-- AlterTable
ALTER TABLE "ticket" ADD COLUMN     "aiResolution" "AiResolution";
