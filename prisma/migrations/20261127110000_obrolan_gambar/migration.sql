-- Gambar di Obrolan (aditif). Pengaturan global di company_settings; bawaan MATI.
ALTER TYPE "FileKind" ADD VALUE 'CHAT_IMAGE';

ALTER TABLE "company_settings"
  ADD COLUMN "chatImagesEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "chatImageMaxMb" INTEGER NOT NULL DEFAULT 5;

CREATE TABLE "chat_attachments" (
    "id" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "fileId" UUID,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purgedAt" TIMESTAMP(3),
    CONSTRAINT "chat_attachments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "chat_attachments_fileId_key" ON "chat_attachments"("fileId");
CREATE INDEX "chat_attachments_messageId_idx" ON "chat_attachments"("messageId");
CREATE INDEX "chat_attachments_senderId_createdAt_idx" ON "chat_attachments"("senderId", "createdAt");
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "chat_messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_size_pos" CHECK ("size" > 0 AND "width" > 0 AND "height" > 0 AND "position" BETWEEN 0 AND 9);
