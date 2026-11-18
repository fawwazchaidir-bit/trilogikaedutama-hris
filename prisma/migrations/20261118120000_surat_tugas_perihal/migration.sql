-- Perihal Surat Tugas cukup "Surat Tugas": maksud/lokasi/waktu sudah ada di badan surat, dan perihal panjang
-- membuat blok Nomor/Perihal padat. Hanya draf yang masih dapat diubah (DRAFT/IN_REVIEW/RETURNED) yang disesuaikan;
-- surat terbit, ditolak, dan dibatalkan tidak disentuh (perihalnya terkunci oleh trigger dan menjadi bagian arsip).
UPDATE "letter_documents" d
SET "subject" = 'Surat Tugas'
FROM "letter_types" t
WHERE d."typeId" = t."id"
  AND t."kind" = 'TUGAS'
  AND d."archiveOnly" = false
  AND d."status" IN ('DRAFT', 'IN_REVIEW', 'RETURNED')
  AND d."subject" <> 'Surat Tugas';
