-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "deletedAt" TIMESTAMPTZ(3),
ADD COLUMN     "purgePending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "replayExpires" TIMESTAMPTZ(3),
ADD COLUMN     "replayHash" TEXT;

-- CreateTable
CREATE TABLE "Template" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "ipHash" TEXT NOT NULL,
    "nextAt" TIMESTAMPTZ(3),
    "repeat" TEXT NOT NULL DEFAULT 'once',
    "lastRunId" UUID,
    "lastError" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Template_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Template_userId_updatedAt_idx" ON "Template"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "Template_nextAt_idx" ON "Template"("nextAt");

-- CreateIndex
CREATE UNIQUE INDEX "Run_replayHash_key" ON "Run"("replayHash");

