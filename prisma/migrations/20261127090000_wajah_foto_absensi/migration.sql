-- Pemeriksaan wajah pada foto absensi (hanya ada/tidaknya wajah; bukan pengenalan identitas). Aditif.
CREATE TYPE "FacePolicyMode" AS ENUM ('OFF', 'FLAG', 'BLOCK');
CREATE TYPE "FaceStatus" AS ENUM ('UNCHECKED', 'FACE', 'NO_FACE');

ALTER TABLE "company_settings" ADD COLUMN "attendanceFaceMode" "FacePolicyMode" NOT NULL DEFAULT 'OFF';
ALTER TABLE "attendance_photos"
  ADD COLUMN "faceStatus" "FaceStatus" NOT NULL DEFAULT 'UNCHECKED',
  ADD COLUMN "faceCount" INTEGER,
  ADD COLUMN "faceScore" DOUBLE PRECISION,
  ADD COLUMN "faceNote" TEXT;

-- Instalasi yang sudah ada: mode "Tandai" (foto tanpa wajah diterima tetapi ditinjau). Hanya berpengaruh bila foto absensi aktif.
UPDATE "company_settings" SET "attendanceFaceMode" = 'FLAG';
