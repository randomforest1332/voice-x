-- AlterTable
ALTER TABLE "Call" ADD COLUMN     "summary" TEXT;

-- CreateTable
CREATE TABLE "SuccessCriterion" (
    "id" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SuccessCriterion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallEvaluation" (
    "id" UUID NOT NULL,
    "callId" UUID NOT NULL,
    "criterionId" UUID,
    "criterionName" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "met" BOOLEAN NOT NULL DEFAULT false,
    "reasoning" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallEvaluation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SuccessCriterion_agentId_idx" ON "SuccessCriterion"("agentId");

-- CreateIndex
CREATE INDEX "CallEvaluation_callId_idx" ON "CallEvaluation"("callId");

-- CreateIndex
CREATE INDEX "CallEvaluation_criterionId_idx" ON "CallEvaluation"("criterionId");

-- AddForeignKey
ALTER TABLE "SuccessCriterion" ADD CONSTRAINT "SuccessCriterion_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallEvaluation" ADD CONSTRAINT "CallEvaluation_callId_fkey" FOREIGN KEY ("callId") REFERENCES "Call"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallEvaluation" ADD CONSTRAINT "CallEvaluation_criterionId_fkey" FOREIGN KEY ("criterionId") REFERENCES "SuccessCriterion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
