-- Bawaan notifikasi per PERAN yang disetel Direktur (desktop + email). Hanya selisih dari bawaan katalog. Murni penambahan.
-- CreateTable
CREATE TABLE "notification_role_defaults" (
    "id" UUID NOT NULL,
    "role" "Role" NOT NULL,
    "type" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updatedById" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_role_defaults_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_role_defaults_role_type_channel_key" ON "notification_role_defaults"("role", "type", "channel");

-- CreateIndex
CREATE INDEX "notification_role_defaults_type_idx" ON "notification_role_defaults"("type");

-- AddForeignKey
ALTER TABLE "notification_role_defaults" ADD CONSTRAINT "notification_role_defaults_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "notification_role_defaults"
  ADD CONSTRAINT "notification_role_defaults_channel_chk" CHECK ("channel" IN ('DESKTOP', 'EMAIL')),
  ADD CONSTRAINT "notification_role_defaults_type_len" CHECK (length("type") BETWEEN 3 AND 80);
