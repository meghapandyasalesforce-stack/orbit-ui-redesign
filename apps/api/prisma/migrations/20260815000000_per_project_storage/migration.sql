-- CreateEnum
CREATE TYPE "DataResidency" AS ENUM ('NATIVE', 'SFMC', 'SALES_CLOUD');

-- CreateEnum
CREATE TYPE "ConnectionProvider" AS ENUM ('SFMC', 'SALES_CLOUD');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('UNTESTED', 'CONNECTED', 'FAILED', 'DISABLED');

-- CreateEnum
CREATE TYPE "ProjectRole" AS ENUM ('LEAD', 'MEMBER', 'VIEWER');

-- DropIndex
DROP INDEX "contacts_organizationId_email_key";

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "projectId" TEXT;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "connectionId" TEXT,
ADD COLUMN     "dataResidency" "DataResidency" NOT NULL DEFAULT 'NATIVE',
ADD COLUMN     "isRestricted" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "project_connections" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "provider" "ConnectionProvider" NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "secretCipher" TEXT,
    "secretIv" TEXT,
    "secretTag" TEXT,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'UNTESTED',
    "lastTestedAt" TIMESTAMP(3),
    "lastTestResult" JSONB,
    "isDegraded" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_members" (
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ProjectRole" NOT NULL DEFAULT 'MEMBER',
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_members_pkey" PRIMARY KEY ("projectId","userId")
);

-- CreateIndex
CREATE INDEX "project_connections_organizationId_provider_idx" ON "project_connections"("organizationId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "project_connections_organizationId_name_key" ON "project_connections"("organizationId", "name");

-- CreateIndex
CREATE INDEX "project_members_userId_idx" ON "project_members"("userId");

-- CreateIndex
CREATE INDEX "contacts_organizationId_projectId_idx" ON "contacts"("organizationId", "projectId");

-- CreateIndex
-- NULLS NOT DISTINCT so a project-less (shared) contact book still rejects
-- duplicate addresses; without it Postgres treats every NULL projectId as
-- unique and the constraint would only apply to project-scoped contacts.
CREATE UNIQUE INDEX "contacts_organizationId_projectId_email_key" ON "contacts"("organizationId", "projectId", "email") NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "project_connections" ADD CONSTRAINT "project_connections_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "project_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

