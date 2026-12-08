-- CreateTable
CREATE TABLE IF NOT EXISTS "EmployeeCard" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "idNumber" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "birthDate" TEXT,
    "gender" TEXT,
    "maritalStatus" TEXT,
    "address" TEXT,
    "city" TEXT,
    "healthFund" TEXT,
    "isIsraeliResident" BOOLEAN NOT NULL DEFAULT true,
    "onboardingStatus" TEXT NOT NULL DEFAULT 'ONBOARDING',
    "startDate" TEXT,
    "jobTitle" TEXT,
    "department" TEXT,
    "workSite" TEXT,
    "hourlyRate" DOUBLE PRECISION NOT NULL DEFAULT 45,
    "nightBonusMode" TEXT NOT NULL DEFAULT 'amount',
    "nightBonusValue" DOUBLE PRECISION NOT NULL DEFAULT 2,
    "bankName" TEXT,
    "bankBranch" TEXT,
    "bankAccount" TEXT,
    "onboardingNotes" TEXT,
    "form101Year" INTEGER NOT NULL DEFAULT 2026,
    "form101Status" TEXT NOT NULL DEFAULT 'MISSING',
    "form101FileName" TEXT,
    "form101Data" JSONB,
    "creditPoints" DOUBLE PRECISION NOT NULL DEFAULT 2.25,
    "creditPointsBreakdown" JSONB,
    "missingFields" JSONB,
    "linkedCandidateId" TEXT,
    "linkedUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeCard_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EmployeeCard_idNumber_key" ON "EmployeeCard"("idNumber");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeCard_fullName_idx" ON "EmployeeCard"("fullName");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeCard_onboardingStatus_idx" ON "EmployeeCard"("onboardingStatus");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeCard_form101Status_idx" ON "EmployeeCard"("form101Status");
