-- Lampiran BERKAS di Obrolan (aditif): PDF, Word/Excel/PowerPoint (OOXML tanpa makro), CSV, TXT; maks. 5 MB per berkas. Memakai sakelar global yang sama dengan gambar.
ALTER TYPE "FileKind" ADD VALUE 'CHAT_FILE';

CREATE TYPE "ChatAttachmentKind" AS ENUM ('IMAGE', 'FILE');

ALTER TABLE "chat_attachments"
  ADD COLUMN "kind" "ChatAttachmentKind" NOT NULL DEFAULT 'IMAGE',
  ADD COLUMN "fileName" TEXT,
  ADD COLUMN "mimeType" TEXT,
  ALTER COLUMN "width" DROP NOT NULL,
  ALTER COLUMN "height" DROP NOT NULL;

ALTER TABLE "chat_attachments" DROP CONSTRAINT "chat_attachments_size_pos";
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_shape" CHECK (
  "size" > 0 AND "position" BETWEEN 0 AND 9
  AND (
    ("kind" = 'IMAGE' AND "width" > 0 AND "height" > 0)
    OR ("kind" = 'FILE' AND "fileName" IS NOT NULL AND "mimeType" IS NOT NULL)
  )
);
