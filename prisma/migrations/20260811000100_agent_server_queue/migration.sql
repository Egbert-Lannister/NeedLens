-- AlterTable
ALTER TABLE "ValidationRun" ADD COLUMN "serverAdvance" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ValidationRun" ADD COLUMN "leaseUntil" DATETIME;
ALTER TABLE "ValidationRun" ADD COLUMN "lastServerTickAt" DATETIME;

-- CreateIndex
CREATE INDEX "ValidationRun_status_serverAdvance_leaseUntil_idx" ON "ValidationRun"("status", "serverAdvance", "leaseUntil");
