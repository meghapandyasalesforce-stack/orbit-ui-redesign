-- CreateEnum
CREATE TYPE "PlanTier" AS ENUM ('TRIAL', 'STANDARD', 'ENTERPRISE');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "maxAdmins" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "maxProjects" INTEGER,
ADD COLUMN     "maxUsers" INTEGER,
ADD COLUMN     "operatorNotes" TEXT,
ADD COLUMN     "plan" "PlanTier" NOT NULL DEFAULT 'STANDARD',
ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "suspendedReason" TEXT;

-- AlterTable
ALTER TABLE "platform_operators" ADD COLUMN     "isOwner" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

