-- CreateTable
CREATE TABLE "platform_operators" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_operators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operator_refresh_tokens" (
    "id" TEXT NOT NULL,
    "operatorId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "familyId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "userAgent" TEXT,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_operators_email_key" ON "platform_operators"("email");

-- CreateIndex
CREATE UNIQUE INDEX "operator_refresh_tokens_tokenHash_key" ON "operator_refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "operator_refresh_tokens_operatorId_idx" ON "operator_refresh_tokens"("operatorId");

-- CreateIndex
CREATE INDEX "operator_refresh_tokens_familyId_idx" ON "operator_refresh_tokens"("familyId");

-- AddForeignKey
ALTER TABLE "operator_refresh_tokens" ADD CONSTRAINT "operator_refresh_tokens_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "platform_operators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

