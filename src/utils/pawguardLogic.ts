import type {
  CageSlot,
  DailyReport,
  HealthCondition,
  PackagePlan,
  PetProfile,
  VaccineRequirement,
  VaccineStatus,
} from '../types/pawguard';

const ACTIVE_OCCUPANCY_STATUSES = new Set([
  'pending_payment',
  'waiting_verification',
  'confirmed',
  'checked_in',
]);

export function formatRupiah(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(safe);
}

export function generateBookingCode(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `PG-${y}${m}${d}-${rand}`;
}

export function buildCheckinTimestamp(dateStr: string, jamCheckin = '14:00'): Date {
  const [hh, mm] = jamCheckin.split(':').map(Number);
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1, hh || 14, mm || 0, 0, 0);
}

export function buildCheckoutTimestamp(dateStr: string, jamCheckout = '12:00'): Date {
  const [hh, mm] = jamCheckout.split(':').map(Number);
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1, hh || 12, mm || 0, 0, 0);
}

export function computeTotalNights(checkinDateStr: string, checkoutDateStr: string): number {
  if (!checkinDateStr || !checkoutDateStr) return 0;
  const [y1, m1, d1] = checkinDateStr.split('-').map(Number);
  const [y2, m2, d2] = checkoutDateStr.split('-').map(Number);
  const utc1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const utc2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  const diffDays = Math.round((utc2 - utc1) / (1000 * 60 * 60 * 24));
  return diffDays;
}

export interface CostCalculationResult {
  valid: boolean;
  error?: string;
  totalMalam: number;
  biayaPaket: number;
  nominalWajibBayar: number;
  sisaTagihan: number;
  bonusGrooming: boolean;
}

export function calculateBookingNightsAndCost(params: {
  checkinDateStr: string;
  checkoutDateStr: string;
  hargaPerMalam: number;
  minimalHariBonusGrooming?: number;
  jenisPembayaran: 'DP 50%' | 'Lunas 100%';
}): CostCalculationResult {
  const totalMalam = computeTotalNights(params.checkinDateStr, params.checkoutDateStr);
  if (totalMalam < 1) {
    return {
      valid: false,
      error: 'Tanggal check-out harus minimal 1 malam setelah tanggal check-in.',
      totalMalam: 0,
      biayaPaket: 0,
      nominalWajibBayar: 0,
      sisaTagihan: 0,
      bonusGrooming: false,
    };
  }
  const biayaPaket = totalMalam * Math.max(0, params.hargaPerMalam);
  const nominalWajibBayar =
    params.jenisPembayaran === 'DP 50%' ? Math.ceil(biayaPaket * 0.5) : biayaPaket;
  const sisaTagihan = biayaPaket;
  const bonusMin = params.minimalHariBonusGrooming ?? 0;
  const bonusGrooming = bonusMin > 0 && totalMalam >= bonusMin;

  return {
    valid: true,
    totalMalam,
    biayaPaket,
    nominalWajibBayar,
    sisaTagihan,
    bonusGrooming,
  };
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  reason?: 'terisi' | 'sterilisasi' | 'locked';
  conflictingSlotId?: string;
}

export function isCageConflicting(params: {
  cageId: string;
  requestedCheckinMs: number;
  requestedCheckoutMs: number;
  jedaSterilisasiJam?: number;
  slots: CageSlot[];
  nowMs?: number;
  ignoreBookingId?: string;
}): ConflictCheckResult {
  const nowMs = params.nowMs ?? Date.now();
  const sterilisasiMs = (params.jedaSterilisasiJam ?? 2) * 3600 * 1000;
  const requestedEndWithBuffer = params.requestedCheckoutMs + sterilisasiMs;

  for (const slot of params.slots) {
    if (slot.cageId !== params.cageId) continue;
    if (params.ignoreBookingId && slot.bookingId === params.ignoreBookingId) continue;
    if (!ACTIVE_OCCUPANCY_STATUSES.has(slot.statusBooking)) continue;

    if (slot.statusBooking === 'pending_payment' && slot.expiresAtMs && slot.expiresAtMs <= nowMs) {
      continue;
    }

    const slotStart = slot.tglCheckinMs;
    const slotEndSteril = slot.waktuSelesaiSterilisasiMs || slot.tglCheckoutMs + sterilisasiMs;

    // Interval overlap check: [reqStart, reqEndBuffer) vs [slotStart, slotEndSteril)
    const overlaps = params.requestedCheckinMs < slotEndSteril && requestedEndWithBuffer > slotStart;
    if (!overlaps) continue;

    if (slot.statusBooking === 'pending_payment') {
      return { hasConflict: true, reason: 'locked', conflictingSlotId: slot.id };
    }

    // Check if overlap is strictly inside the 2-hour post-checkout sterilization window
    if (params.requestedCheckinMs >= slot.tglCheckoutMs && params.requestedCheckinMs < slotEndSteril) {
      return { hasConflict: true, reason: 'sterilisasi', conflictingSlotId: slot.id };
    }

    return { hasConflict: true, reason: 'terisi', conflictingSlotId: slot.id };
  }

  return { hasConflict: false };
}

export interface LateFeeResult {
  lateMinutes: number;
  tier: 'on_time' | 'grace_period' | 'hourly_fine' | 'extra_night';
  denda: number;
  keterangan: string;
}

export function calculateLateCheckoutFee(params: {
  scheduledCheckoutMs: number;
  actualCheckoutMs: number;
  toleransiTelatMenit: number;
  jamBatasDendaHarian: string; // e.g., "16:00"
  dendaDealPerJam: number;
  hargaDealPerMalam: number;
}): LateFeeResult {
  const diffMs = params.actualCheckoutMs - params.scheduledCheckoutMs;
  if (diffMs <= 0) {
    return {
      lateMinutes: 0,
      tier: 'on_time',
      denda: 0,
      keterangan: 'Check-out tepat waktu (Rp 0).',
    };
  }

  const lateMinutes = Math.ceil(diffMs / 60000);
  if (lateMinutes <= params.toleransiTelatMenit) {
    return {
      lateMinutes,
      tier: 'grace_period',
      denda: 0,
      keterangan: `Toleransi keterlambatan ${lateMinutes} menit (gratis hingga ${params.toleransiTelatMenit} menit).`,
    };
  }

  // Compute cutoff timestamp on the scheduled checkout date (default 16:00)
  const scheduledDate = new Date(params.scheduledCheckoutMs);
  const [cutoffH, cutoffM] = params.jamBatasDendaHarian.split(':').map(Number);
  const cutoffDate = new Date(
    scheduledDate.getFullYear(),
    scheduledDate.getMonth(),
    scheduledDate.getDate(),
    cutoffH || 16,
    cutoffM || 0,
    0,
    0,
  );

  if (params.actualCheckoutMs > cutoffDate.getTime()) {
    return {
      lateMinutes,
      tier: 'extra_night',
      denda: params.hargaDealPerMalam,
      keterangan: `Lewat batas pukul ${params.jamBatasDendaHarian} — dihitung tambahan 1 malam penuh.`,
    };
  }

  const billableMinutes = lateMinutes - params.toleransiTelatMenit;
  const billableHours = Math.max(1, Math.ceil(billableMinutes / 60));
  const denda = billableHours * params.dendaDealPerJam;
  return {
    lateMinutes,
    tier: 'hourly_fine',
    denda,
    keterangan: `Telat ${lateMinutes} menit (${billableHours} jam kena denda x ${formatRupiah(params.dendaDealPerJam)}).`,
  };
}

export interface RefundResult {
  daysBeforeCheckin: number;
  refundPercent: number;
  refundAmount: number;
  policyLabel: string;
}

export function calculateRefundPolicy(params: {
  checkinMs: number;
  cancelMs: number;
  nominalSudahBayar: number;
}): RefundResult {
  const diffDays = (params.checkinMs - params.cancelMs) / (1000 * 60 * 60 * 24);
  const daysBeforeCheckin = Math.floor(diffDays);

  if (daysBeforeCheckin >= 3) {
    return {
      daysBeforeCheckin,
      refundPercent: 100,
      refundAmount: params.nominalSudahBayar,
      policyLabel: 'Pembatalan H-3 atau lebih awal: Pengembalian dana 100%.',
    };
  }
  if (daysBeforeCheckin >= 1) {
    return {
      daysBeforeCheckin,
      refundPercent: 50,
      refundAmount: Math.round(params.nominalSudahBayar * 0.5),
      policyLabel: 'Pembatalan H-1 s/d H-2: Pengembalian dana 50%.',
    };
  }
  return {
    daysBeforeCheckin,
    refundPercent: 0,
    refundAmount: 0,
    policyLabel: 'Pembatalan di Hari-H: Uang DP / pembayaran hangus (0%).',
  };
}

export interface PetEligibilityResult {
  eligible: boolean;
  blockedContagious: boolean;
  reason?: string;
}

export function validatePetForPackage(
  pet: Pick<PetProfile, 'kondisiKesehatan' | 'statusVaksin' | 'jenisHewan'>,
  pkg: Pick<PackagePlan, 'syaratVaksin' | 'kategoriHewan' | 'namaPaket'>,
): PetEligibilityResult {
  if (pet.kondisiKesehatan === ('Sakit Menular' as HealthCondition)) {
    return {
      eligible: false,
      blockedContagious: true,
      reason:
        'Demi keamanan seluruh anabul lain, hewan dengan kondisi Sakit Menular tidak dapat dipesan melalui booking reguler. Silakan konsultasikan langsung dengan Admin via WhatsApp.',
    };
  }

  if (pkg.kategoriHewan !== 'Semua' && pet.jenisHewan !== pkg.kategoriHewan) {
    return {
      eligible: false,
      blockedContagious: false,
      reason: `Paket ${pkg.namaPaket} dikhususkan untuk kategori ${pkg.kategoriHewan}.`,
    };
  }

  const req: VaccineRequirement = pkg.syaratVaksin;
  const status: VaccineStatus = pet.statusVaksin;

  if (req === 'Wajib Vaksin Lengkap' && status !== 'Lengkap') {
    return {
      eligible: false,
      blockedContagious: false,
      reason: `Paket ${pkg.namaPaket} mewajibkan status vaksin Lengkap.`,
    };
  }

  if (req === 'Minimal Dosis 1' && status === 'Belum') {
    return {
      eligible: false,
      blockedContagious: false,
      reason: `Paket ${pkg.namaPaket} mensyaratkan minimal Vaksin Dosis Pertama.`,
    };
  }

  return { eligible: true, blockedContagious: false };
}

export interface DailyComplianceStatus {
  bookingId: string;
  submittedToday: number;
  requiredQuota: number;
  isComplete: boolean;
  isOverdueAlarm: boolean;
}

export function checkDailyReportCompliance(params: {
  bookingId: string;
  todayStr: string; // YYYY-MM-DD
  requiredQuota: number;
  reports: DailyReport[];
  localHour: number; // 0-23
}): DailyComplianceStatus {
  const submittedToday = params.reports.filter(
    (r) => r.bookingId === params.bookingId && r.tanggalLaporan === params.todayStr,
  ).length;
  const isComplete = submittedToday >= params.requiredQuota;
  const isOverdueAlarm = !isComplete && params.localHour >= 17;

  return {
    bookingId: params.bookingId,
    submittedToday,
    requiredQuota: params.requiredQuota,
    isComplete,
    isOverdueAlarm,
  };
}

export function normalizeWhatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  return digits;
}

export function buildWhatsAppLink(phone: string, message: string): string {
  const normalized = normalizeWhatsappNumber(phone);
  if (!normalized) return `https://wa.me/?text=${encodeURIComponent(message)}`;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function buildDailyReportWhatsAppMessage(params: {
  userNama: string;
  petNama: string;
  kodeBooking: string;
  kodeKandang: string;
  sesiKe: number;
  statusMakan: string;
  statusPupPipis: string;
  catatanAktivitas: string;
  appUrl: string;
}): string {
  return [
    `Halo Kak ${params.userNama}! Berikut laporan harian PawGuard untuk *${params.petNama}* (${params.kodeBooking} · Kandang ${params.kodeKandang}):`,
    `• Sesi ke-${params.sesiKe}`,
    `• Nafsu Makan: ${params.statusMakan}`,
    `• Kondisi Pup/Pipis: ${params.statusPupPipis}`,
    `• Catatan: ${params.catatanAktivitas || 'Anabul aktif dan nyaman.'}`,
    ``,
    `Lihat foto/video lengkap di Dashboard PawGuard: ${params.appUrl}`,
  ].join('\n');
}

export const PRESENCE_STALE_MS = 2 * 60 * 1000;

export function pruneActiveTabs(
  activeTabs?: Record<string, number> | null,
  nowMs = Date.now(),
): Record<string, number> {
  if (!activeTabs || typeof activeTabs !== 'object') return {};
  const next: Record<string, number> = {};
  for (const [tabId, ts] of Object.entries(activeTabs)) {
    if (typeof ts === 'number' && Number.isFinite(ts) && nowMs - ts <= PRESENCE_STALE_MS) {
      next[tabId] = ts;
    }
  }
  return next;
}

export function countActiveTabs(
  activeTabs?: Record<string, number> | null,
  nowMs = Date.now(),
): number {
  return Object.keys(pruneActiveTabs(activeTabs, nowMs)).length;
}

export function isUserCurrentlyOnline(
  isOnline: boolean,
  lastActiveAt?: string,
  nowMs = Date.now(),
  activeTabs?: Record<string, number> | null,
): boolean {
  if (activeTabs && typeof activeTabs === 'object') {
    const activeCount = countActiveTabs(activeTabs, nowMs);
    if (activeCount > 0) return true;
    // When activeTabs explicitly exists and has 0 fresh tabs, user is offline
    if (Object.keys(activeTabs).length > 0 || !isOnline) return false;
  }
  if (!isOnline || !lastActiveAt) return false;
  const activeMs = Date.parse(lastActiveAt);
  if (Number.isNaN(activeMs)) return false;
  return nowMs - activeMs <= PRESENCE_STALE_MS;
}

export function resolveAssetUrl(url?: string, baseUrl?: string): string {
  if (!url) return '';
  if (url.startsWith('/src/assets/')) {
    const viteBase =
      baseUrl ?? (import.meta.env ? import.meta.env.BASE_URL || '/' : '/');
    const cleanBase = viteBase.endsWith('/') ? viteBase : `${viteBase}/`;
    return `${cleanBase}${url.slice(1)}`;
  }
  return url;
}
