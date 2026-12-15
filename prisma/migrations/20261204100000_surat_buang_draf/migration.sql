-- Buang draf surat (soft delete, aditif): draf yang belum pernah bernomor dapat dibuang pembuatnya, Direktur, atau HR (pembuat diberi tahu bila dibuang orang lain); baris tetap ada (jejak audit), tidak tampil di daftar, tidak dapat dibuka/diubah/dipulihkan.
ALTER TABLE "letter_documents" ADD COLUMN "discardedAt" TIMESTAMP(3);
ALTER TABLE "letter_documents" ADD COLUMN "discardedById" UUID;
ALTER TABLE "letter_documents" ADD CONSTRAINT "letter_documents_discard_shape"
  CHECK ("discardedAt" IS NULL OR ("discardedById" IS NOT NULL AND "status" = 'DRAFT' AND "number" IS NULL AND "pdfFileId" IS NULL));
CREATE INDEX "letter_documents_discardedAt_idx" ON "letter_documents"("discardedAt");

CREATE OR REPLACE FUNCTION trg_letter_documents_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'HRIS-GUARD: Dokumen surat tidak boleh dihapus (batalkan dengan alasan)' USING ERRCODE = 'restrict_violation';
  END IF;
  -- Draf yang dibuang (soft delete): hanya dari Draf yang belum pernah bernomor/berPDF, dengan pembuang tercatat (pembuat, Direktur, atau HR — kewenangan diperiksa aplikasi); setelah itu terkunci total dan tidak dapat dipulihkan.
  IF OLD."discardedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'HRIS-GUARD: Draf surat yang sudah dibuang terkunci' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."discardedAt" IS NOT NULL AND (OLD."status" <> 'DRAFT' OR NEW."status" <> 'DRAFT' OR OLD."number" IS NOT NULL OR NEW."number" IS NOT NULL OR OLD."pdfFileId" IS NOT NULL OR NEW."discardedById" IS NULL) THEN
    RAISE EXCEPTION 'HRIS-GUARD: Hanya draf yang belum pernah bernomor yang dapat dibuang, dan pembuangnya wajib tercatat' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."creatorId" <> OLD."creatorId" OR NEW."typeId" <> OLD."typeId" OR NEW."series" <> OLD."series" OR NEW."verifyToken" <> OLD."verifyToken" OR NEW."archiveOnly" <> OLD."archiveOnly" THEN
    RAISE EXCEPTION 'HRIS-GUARD: Pembuat, jenis, seri, token verifikasi, dan mode arsip dokumen surat tidak dapat diubah' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" IN ('REJECTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'HRIS-GUARD: Dokumen surat yang ditolak/dibatalkan terkunci' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
       (OLD."status" IN ('DRAFT', 'RETURNED') AND NEW."status" = 'IN_REVIEW')
    OR (OLD."status" = 'IN_REVIEW' AND NEW."status" IN ('DRAFT', 'RETURNED', 'ISSUED', 'REJECTED'))
    OR (OLD."status" = 'ISSUED' AND NEW."status" = 'CANCELLED')
  ) THEN
    RAISE EXCEPTION 'HRIS-GUARD: Perpindahan status surat % -> % tidak diizinkan', OLD."status", NEW."status" USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'ISSUED' AND (
       NEW."number" IS DISTINCT FROM OLD."number" OR NEW."seqNo" IS DISTINCT FROM OLD."seqNo" OR NEW."seqYear" IS DISTINCT FROM OLD."seqYear"
    OR NEW."issueDate" IS DISTINCT FROM OLD."issueDate" OR NEW."assignment"::text IS DISTINCT FROM OLD."assignment"::text
    OR NEW."subject" IS DISTINCT FROM OLD."subject" OR NEW."body"::text IS DISTINCT FROM OLD."body"::text OR NEW."snapshot"::text IS DISTINCT FROM OLD."snapshot"::text
    OR NEW."signerId" IS DISTINCT FROM OLD."signerId" OR NEW."recipientLines" IS DISTINCT FROM OLD."recipientLines" OR NEW."cc" IS DISTINCT FROM OLD."cc"
  ) THEN
    RAISE EXCEPTION 'HRIS-GUARD: Isi, nomor, dan PDF surat yang sudah terbit terkunci (batalkan lalu buat surat baru)' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" IN ('ISSUED', 'CANCELLED') AND (NEW."pdfFileId" IS DISTINCT FROM OLD."pdfFileId" OR NEW."pdfSha256" IS DISTINCT FROM OLD."pdfSha256")
     AND NOT (OLD."archiveOnly" AND OLD."pdfFileId" IS NULL AND OLD."pdfSha256" IS NULL AND NEW."pdfFileId" IS NOT NULL AND NEW."pdfSha256" IS NOT NULL) THEN
    RAISE EXCEPTION 'HRIS-GUARD: PDF dan hash surat yang sudah terbit terkunci' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."status" = 'ISSUED' AND OLD."status" <> 'ISSUED' AND (NEW."number" IS NULL OR NEW."seqNo" IS NULL OR (NOT NEW."archiveOnly" AND (NEW."pdfFileId" IS NULL OR NEW."pdfSha256" IS NULL))) THEN
    RAISE EXCEPTION 'HRIS-GUARD: Surat terbit wajib memiliki nomor, PDF, dan hash' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."number" IS NOT NULL AND NEW."number" IS DISTINCT FROM OLD."number" THEN
    RAISE EXCEPTION 'HRIS-GUARD: Nomor surat tidak dapat diubah' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
