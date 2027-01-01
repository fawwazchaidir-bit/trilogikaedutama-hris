import sharp from "sharp";

const SIZE = 160;

/** Logo apa pun (persegi berlatar putih, dst.) → PNG lingkaran 160px dengan sudut transparan: tampil rapi di atas latar apa pun, tanpa bergantung pada `border-radius` (Outlook desktop mengabaikannya). */
export async function circleLogoPng(bytes: Buffer | Uint8Array): Promise<Buffer> {
  const mask = Buffer.from(`<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg"><circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2}" fill="#fff"/></svg>`);
  return sharp(bytes).resize(SIZE, SIZE, { fit: "cover", background: "#ffffff" }).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png({ compressionLevel: 9 }).toBuffer();
}
