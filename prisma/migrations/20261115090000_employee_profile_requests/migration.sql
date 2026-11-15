-- Tempat & tanggal lahir karyawan; pengajuan perubahan data diri oleh karyawan (disetujui HR/Direktur); catatan pengingat SDM (ulang tahun). Aditif.
-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "birthDate" DATE,
ADD COLUMN     "birthPlace" TEXT;

-- CreateTable
CREATE TABLE "employee_profile_requests" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "changes" JSONB NOT NULL,
    "before" JSONB NOT NULL,
    "bankAccountEnc" TEXT,
    "bankAccountLast4" TEXT,
    "note" TEXT,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_profile_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_reminder_log" (
    "id" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" UUID NOT NULL,
    "periodKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hr_reminder_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_profile_requests_employeeId_status_idx" ON "employee_profile_requests"("employeeId", "status");

-- CreateIndex
CREATE INDEX "employee_profile_requests_status_createdAt_idx" ON "employee_profile_requests"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "hr_reminder_log_kind_subjectId_periodKey_key" ON "hr_reminder_log"("kind", "subjectId", "periodKey");

-- AddForeignKey
ALTER TABLE "employee_profile_requests" ADD CONSTRAINT "employee_profile_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─────────────────────────── Pengaman tingkat database ───────────────────────────

-- Tanggal lahir wajar (batas atas "tidak di masa depan" dijaga layanan karena CURRENT_DATE tidak boleh dipakai di CHECK yang dapat dipulihkan ulang).
ALTER TABLE "employees" ADD CONSTRAINT "employees_birth_date_sane" CHECK ("birthDate" IS NULL OR "birthDate" >= DATE '1900-01-01');

-- Satu pengajuan perubahan data yang MENUNGGU per karyawan — dijaga database, bukan hanya aplikasi (klik ganda / dua tab tidak menumpuk pengajuan).
CREATE UNIQUE INDEX "employee_profile_requests_one_pending" ON "employee_profile_requests" ("employeeId") WHERE "status" = 'PENDING';

ALTER TABLE "employee_profile_requests" ADD CONSTRAINT "employee_profile_requests_has_change" CHECK (
  jsonb_typeof("changes") = 'object' AND jsonb_typeof("before") = 'object'
  AND ("changes" <> '{}'::jsonb OR "bankAccountEnc" IS NOT NULL)
);
-- Nomor rekening yang diajukan tidak pernah disimpan polos: selalu bersama 4 digit terakhir, dan keduanya hadir atau tidak sama sekali.
ALTER TABLE "employee_profile_requests" ADD CONSTRAINT "employee_profile_requests_bank_pair" CHECK (
  ("bankAccountEnc" IS NULL) = ("bankAccountLast4" IS NULL)
);
-- Diputuskan/dibatalkan = ada waktu & pelaku; penolakan wajib beralasan.
ALTER TABLE "employee_profile_requests" ADD CONSTRAINT "employee_profile_requests_decided" CHECK (
  ("status" = 'PENDING' AND "decidedAt" IS NULL AND "decidedById" IS NULL)
  OR ("status" <> 'PENDING' AND "decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL)
);
ALTER TABLE "employee_profile_requests" ADD CONSTRAINT "employee_profile_requests_reject_reason" CHECK (
  "status" <> 'REJECTED' OR char_length(btrim(coalesce("decisionNote", ''))) >= 5
);

CREATE FUNCTION trg_employee_profile_requests_guard() RETURNS trigger AS $$
DECLARE
  emp_user uuid;
  emp_role text;
  decider_role text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'HRIS-GUARD: Pengajuan perubahan data tidak boleh dihapus (batalkan dengan alasan)' USING ERRCODE = 'restrict_violation';
  END IF;
  -- Yang sudah diputuskan/dibatalkan terkunci sepenuhnya.
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'HRIS-GUARD: Pengajuan perubahan data yang sudah diputuskan terkunci' USING ERRCODE = 'restrict_violation';
  END IF;
  -- Isi pengajuan tidak dapat diubah (ajukan ulang bila perlu).
  IF NEW."employeeId" <> OLD."employeeId" OR NEW."requestedById" <> OLD."requestedById" OR NEW."changes" <> OLD."changes" OR NEW."before" <> OLD."before"
     OR NEW."bankAccountEnc" IS DISTINCT FROM OLD."bankAccountEnc" OR NEW."bankAccountLast4" IS DISTINCT FROM OLD."bankAccountLast4"
     OR NEW."note" IS DISTINCT FROM OLD."note" THEN
    RAISE EXCEPTION 'HRIS-GUARD: Isi pengajuan perubahan data tidak dapat diubah' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."status" = 'APPROVED' THEN
    -- Pemisahan tugas: data akun HR disetel Direktur. Selain Direktur (SUPER_ADMIN), tidak ada yang boleh menyetujui perubahan data DIRINYA SENDIRI
    -- maupun data karyawan yang akunnya berperan HR (HR tidak menyetujui sesamanya).
    SELECT e."userId", u."role"::text INTO emp_user, emp_role FROM "employees" e LEFT JOIN "users" u ON u."id" = e."userId" WHERE e."id" = NEW."employeeId";
    SELECT "role"::text INTO decider_role FROM "users" WHERE "id" = NEW."decidedById";
    IF decider_role IS DISTINCT FROM 'SUPER_ADMIN' AND (emp_role = 'HR_ADMIN' OR (emp_user IS NOT NULL AND emp_user = NEW."decidedById")) THEN
      RAISE EXCEPTION 'HRIS-GUARD: Perubahan data diri sendiri atau data akun HR hanya dapat disetujui oleh Direktur' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER employee_profile_requests_guard BEFORE UPDATE OR DELETE ON "employee_profile_requests"
  FOR EACH ROW EXECUTE FUNCTION trg_employee_profile_requests_guard();
