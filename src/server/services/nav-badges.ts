import type { Actor } from "@/server/actor";
import { can } from "@/lib/permissions";
import { lettersEnabled } from "@/server/env";
import { unreadCount } from "@/server/services/notifications";
import { pendingLeaveCount } from "@/server/services/leave";
import { pendingProfileRequestCount } from "@/server/services/profile-requests";
import { pendingOvertimeCount } from "@/server/services/overtime";
import { openLocationReviewCount } from "@/server/services/location";
import { documentAttentionCount } from "@/server/services/documents";
import { pendingAllowanceCount } from "@/server/services/assignments";
import { pendingReviewCount } from "@/server/services/letters/documents";
import { teamPendingCount } from "@/server/services/org";
import { openChecklistCount } from "@/server/services/employee-checklists";
import { countMyOverdueTasks } from "@/server/services/training/work";

export interface NavBadges {
  /** Waktu server (ms) saat hitungan dimulai; klien hanya menerima snapshot yang tidak lebih lama dari yang sedang tampil (urutan respons tidak terjamin). */
  at: number;
  /** Notifikasi belum dibaca (lonceng). */
  unread: number;
  /** Lencana "menunggu" per butir menu (hanya yang relevan bagi pengguna; 0 = tanpa lencana). Obrolan memakai alirannya sendiri. */
  badges: { href: string; count: number }[];
}

/** Konteks dari `loadNav` (sudah dihitung bersama menu) agar tidak dihitung dua kali. */
export interface NavBadgeContext { trainingVisible: boolean; teamIds: string[]; myChecklist: number }

/**
 * Seluruh hitungan lencana menu + lonceng. Dipakai layout (nilai awal saat halaman dimuat) DAN `GET /api/nav-badges`
 * (penyegaran di browser: layout tidak dirender ulang saat berpindah halaman, sehingga tanpa ini lencana basi sampai muat ulang penuh).
 * Setiap hitungan memakai fungsi layanan yang sama dengan halaman tujuannya → angka lencana = isi antrean.
 */
export async function computeNavBadges(user: Actor, ctx: NavBadgeContext): Promise<NavBadges> {
  const at = Date.now();
  const overdueTasks = ctx.trainingVisible ? await countMyOverdueTasks(user) : 0;
  const [unread, pending, pendingOt, openLoc, docAttention, pendingAllowance, pendingProfile] = await Promise.all([
    unreadCount(user),
    can(user.role, "leave:review") ? pendingLeaveCount(user) : Promise.resolve(0),
    can(user.role, "overtime:review") ? pendingOvertimeCount(user) : Promise.resolve(0),
    can(user.role, "location:review") ? openLocationReviewCount(user) : Promise.resolve(0),
    can(user.role, "document:view_all") ? documentAttentionCount(user) : Promise.resolve(0),
    can(user.role, "assignment:manage") ? pendingAllowanceCount() : Promise.resolve(0),
    can(user.role, "profile_request:review") ? pendingProfileRequestCount(user) : Promise.resolve(0),
  ]);
  const pendingLetters = lettersEnabled() ? await pendingReviewCount(user) : 0;
  const teamPending = ctx.teamIds.length ? await teamPendingCount(user, ctx.teamIds) : 0;
  const openLifecycle = can(user.role, "employee:view") ? await openChecklistCount() : 0;
  return {
    at,
    unread,
    badges: [
      { href: "/pengajuan", count: pending }, { href: "/lembur", count: pendingOt }, { href: "/lokasi", count: openLoc }, { href: "/dokumen", count: docAttention },
      // Persuratan: surat yang menunggu TANDA TANGAN pengguna (sama dengan tab "Perlu tanda tangan") + uang harian menunggu bagi pengelola penugasan.
      { href: "/persuratan", count: pendingAllowance + pendingLetters },
      { href: "/persuratan/surat-tugas", count: lettersEnabled() ? 0 : pendingAllowance },
      { href: "/training/tugas-saya", count: overdueTasks }, { href: "/persetujuan-tim", count: teamPending }, { href: "/masuk-berhenti", count: openLifecycle },
      { href: "/checklist-saya", count: ctx.myChecklist }, { href: "/perubahan-data", count: pendingProfile },
    ],
  };
}
