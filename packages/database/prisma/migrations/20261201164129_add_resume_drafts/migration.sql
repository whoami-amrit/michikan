CREATE TYPE "ResumeExtractionStatus" AS ENUM ('NONE', 'QUEUED', 'PROCESSING', 'DONE', 'FAILED');

CREATE TYPE "ResumeExtractionError" AS ENUM ('QUOTA_EXCEEDED', 'PROVIDER_UNAVAILABLE', 'INVALID_FILE', 'INTERNAL');

ALTER TYPE "AiRunKind" ADD VALUE 'RESUME_EXTRACTION';

CREATE TABLE "ResumeDraft" (
    "id" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Untitled',
    "json" JSONB NOT NULL,
    "unclassified" JSONB,
    "warnings" JSONB,
    "extractionStatus" "ResumeExtractionStatus" NOT NULL DEFAULT 'NONE',
    "extractionError" "ResumeExtractionError",
    "extractionAiRunId" INTEGER,
    "sourceFilename" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ResumeDraft_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ResumeDraft_userId_expiresAt_idx" ON "ResumeDraft"("userId", "expiresAt");

CREATE INDEX "ResumeDraft_expiresAt_idx" ON "ResumeDraft"("expiresAt");

ALTER TABLE "ResumeDraft" ADD CONSTRAINT "ResumeDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."ResumeDraft" ENABLE ROW LEVEL SECURITY;
