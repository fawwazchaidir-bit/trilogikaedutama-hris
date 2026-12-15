import { route } from "@/server/http";
import { loadNav } from "@/server/nav";
import { computeNavBadges } from "@/server/services/nav-badges";

/** Lencana menu + lonceng terbaru untuk pengguna ini (dipanggil AppShell saat berpindah halaman, saat tab kembali aktif, dan berkala). Hanya baca. */
export const GET = route(async ({ actor }) => {
  const { trainingVisible, teamIds, myChecklist } = await loadNav(actor);
  return computeNavBadges(actor, { trainingVisible, teamIds, myChecklist });
}, { passiveSession: true });   // penyegaran otomatis bukan tindakan pengguna: tidak boleh memperpanjang sesi (batas idle tetap berlaku)
