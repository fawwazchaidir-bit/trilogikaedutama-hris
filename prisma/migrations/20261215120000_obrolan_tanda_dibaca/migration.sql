-- Tanda dibaca di Obrolan (aditif): sakelar GLOBAL oleh Direktur; bawaan NYALA. Mati = pesan sendiri hanya bertanda "terkirim" (tanpa centang biru, tanpa jumlah pembaca).
ALTER TABLE "company_settings"
  ADD COLUMN "chatReadReceiptsEnabled" BOOLEAN NOT NULL DEFAULT true;
