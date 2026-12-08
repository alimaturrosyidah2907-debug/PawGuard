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

export interface ParsedGoogleMapsResult {
  valid: boolean;
  isShortLink: boolean;
  sourceType: 'embed' | 'place_url' | 'coords' | 'query' | 'short_link' | 'empty';
  embedUrl?: string;
  lat?: number;
  lng?: number;
  placeName?: string;
  address?: string;
  externalUrl?: string;
  message?: string;
}

function safeDecodePlace(raw: string): string {
  const withSpaces = raw.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(withSpaces).trim();
  } catch {
    return withSpaces.trim();
  }
}

function parseLatLngPair(text: string): { lat: number; lng: number } | null {
  const m = text.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function extractPlaceShortTitle(fullPlace: string): string {
  const parts = fullPlace
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts[0] || fullPlace;
}

export function parseGoogleMapsInput(rawInput?: string): ParsedGoogleMapsResult {
  const raw = (rawInput || '').trim();
  if (!raw) {
    return { valid: false, isShortLink: false, sourceType: 'empty' };
  }

  const iframeMatch = raw.match(/src\s*=\s*["']([^"']+)["']/i);
  const candidate = iframeMatch ? iframeMatch[1].trim() : raw;

  if (/^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)(\/|\?|$)/i.test(candidate)) {
    const ext = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    return {
      valid: false,
      isShortLink: true,
      sourceType: 'short_link',
      externalUrl: ext,
      message:
        'Link pendek Google Maps tidak memuat koordinat secara langsung. Klik "Buka Link", lalu salin URL panjang dari address bar (https://www.google.com/maps/place/...) dan tempel di sini.',
    };
  }

  const directCoords = parseLatLngPair(candidate);
  if (directCoords) {
    return {
      valid: true,
      isShortLink: false,
      sourceType: 'coords',
      lat: directCoords.lat,
      lng: directCoords.lng,
      embedUrl: `https://maps.google.com/maps?q=${directCoords.lat},${directCoords.lng}&z=16&output=embed`,
      externalUrl: `https://www.google.com/maps/search/?api=1&query=${directCoords.lat},${directCoords.lng}`,
      message: `Koordinat terdeteksi (${directCoords.lat}, ${directCoords.lng}).`,
    };
  }

  const looksLikeUrl =
    /^https?:\/\//i.test(candidate) ||
    /^(www\.)?(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)/i.test(candidate);

  if (looksLikeUrl) {
    const withProto = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    let url: URL;
    try {
      url = new URL(withProto);
    } catch {
      return {
        valid: false,
        isShortLink: false,
        sourceType: 'empty',
        message: 'Format URL Google Maps tidak valid.',
      };
    }

    const hostLower = url.hostname.toLowerCase();
    const isGoogleMapsHost =
      hostLower.includes('google.') &&
      (hostLower.startsWith('maps.') || url.pathname.toLowerCase().includes('/maps'));
    if (!isGoogleMapsHost) {
      return {
        valid: false,
        isShortLink: false,
        sourceType: 'empty',
        message: 'URL harus berasal dari Google Maps (google.com/maps/... atau maps.google.com/...).',
      };
    }

    const fullStr = url.toString();

    // 1. Check already-valid Google Maps embed URLs (/maps/embed or ?output=embed)
    if (url.pathname.toLowerCase().includes('/maps/embed')) {
      const pbCoords = fullStr.match(/!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/);
      const pbPlace = fullStr.match(/!2s([^!&]+)/);
      const lng = pbCoords ? Number(pbCoords[1]) : undefined;
      const lat = pbCoords ? Number(pbCoords[2]) : undefined;
      const rawPlace = pbPlace ? safeDecodePlace(pbPlace[1]) : undefined;
      const placeName = rawPlace ? extractPlaceShortTitle(rawPlace) : undefined;
      return {
        valid: true,
        isShortLink: false,
        sourceType: 'embed',
        embedUrl: fullStr,
        lat,
        lng,
        placeName,
        address: rawPlace,
        externalUrl:
          lat !== undefined && lng !== undefined
            ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
            : rawPlace
              ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(rawPlace)}`
              : fullStr,
        message: rawPlace
          ? `Embed Google Maps valid terdeteksi (${rawPlace}).`
          : 'Embed Google Maps valid terdeteksi.',
      };
    }

    // 2. Extract pin coordinates (!3d...!4d...) or camera (@lat,lng)
    const pinMatch = fullStr.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    const viewMatch = fullStr.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    const qParam =
      url.searchParams.get('q') ||
      url.searchParams.get('query') ||
      url.searchParams.get('destination') ||
      url.searchParams.get('ll') ||
      url.searchParams.get('center') ||
      '';
    const qCoords = qParam ? parseLatLngPair(qParam) : null;

    const lat = pinMatch
      ? Number(pinMatch[1])
      : qCoords
        ? qCoords.lat
        : viewMatch
          ? Number(viewMatch[1])
          : undefined;
    const lng = pinMatch
      ? Number(pinMatch[2])
      : qCoords
        ? qCoords.lng
        : viewMatch
          ? Number(viewMatch[2])
          : undefined;

    // 3. Extract place name from /maps/place/<PlaceName>/ or ?q= / ?query=
    const placePathMatch = url.pathname.match(/\/maps\/place\/([^/]+)/i);
    const decodedPathPlace = placePathMatch ? safeDecodePlace(placePathMatch[1]) : '';
    const searchPlaceMatch = url.pathname.match(/\/maps\/search\/([^/]+)/i);
    const decodedSearchPlace = searchPlaceMatch ? safeDecodePlace(searchPlaceMatch[1]) : '';

    let rawPlaceText = decodedPathPlace || decodedSearchPlace || (!qCoords ? qParam.trim() : '');
    if (rawPlaceText.startsWith('@') || parseLatLngPair(rawPlaceText)) {
      rawPlaceText = '';
    }

    if (url.searchParams.get('output') === 'embed' && (qParam || url.searchParams.has('pb'))) {
      return {
        valid: true,
        isShortLink: false,
        sourceType: 'embed',
        embedUrl: fullStr,
        lat,
        lng,
        placeName: rawPlaceText ? extractPlaceShortTitle(rawPlaceText) : undefined,
        address: rawPlaceText || undefined,
        externalUrl:
          lat !== undefined && lng !== undefined
            ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
            : rawPlaceText
              ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(rawPlaceText)}`
              : fullStr,
        message: rawPlaceText
          ? `Lokasi terdeteksi: ${rawPlaceText}`
          : lat !== undefined && lng !== undefined
            ? `Koordinat embed terdeteksi (${lat}, ${lng}).`
            : 'URL Embed Google Maps valid.',
      };
    }

    if (lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng)) {
      return {
        valid: true,
        isShortLink: false,
        sourceType: 'place_url',
        lat,
        lng,
        placeName: rawPlaceText ? extractPlaceShortTitle(rawPlaceText) : undefined,
        address: rawPlaceText || undefined,
        embedUrl: `https://maps.google.com/maps?q=${lat},${lng}&z=16&output=embed`,
        externalUrl: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
        message: rawPlaceText
          ? `Tempat & koordinat terdeteksi: ${rawPlaceText} (${lat.toFixed(5)}, ${lng.toFixed(5)})`
          : `Koordinat lokasi terdeteksi (${lat.toFixed(5)}, ${lng.toFixed(5)}).`,
      };
    }

    if (rawPlaceText) {
      return {
        valid: true,
        isShortLink: false,
        sourceType: 'place_url',
        placeName: extractPlaceShortTitle(rawPlaceText),
        address: rawPlaceText,
        embedUrl: `https://maps.google.com/maps?q=${encodeURIComponent(rawPlaceText)}&z=15&output=embed`,
        externalUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(rawPlaceText)}`,
        message: `Tempat terdeteksi: ${rawPlaceText}`,
      };
    }

    return {
      valid: false,
      isShortLink: false,
      sourceType: 'empty',
      message: 'Link Google Maps tidak memuat nama tempat maupun koordinat.',
    };
  }

  // Plain place name or street address
  return {
    valid: true,
    isShortLink: false,
    sourceType: 'query',
    placeName: extractPlaceShortTitle(raw),
    address: raw,
    embedUrl: `https://maps.google.com/maps?q=${encodeURIComponent(raw)}&z=15&output=embed`,
    externalUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(raw)}`,
    message: `Alamat/tempat terdeteksi: ${raw}`,
  };
}

export function resolveMapEmbedUrl(params: {
  mapEmbedUrl?: string;
  mapLat?: number;
  mapLng?: number;
  mapNamaLokasi?: string;
  mapAlamat?: string;
}): string {
  const parsed = parseGoogleMapsInput(params.mapEmbedUrl);
  if (parsed.valid && parsed.embedUrl) {
    return parsed.embedUrl;
  }
  if (
    typeof params.mapLat === 'number' &&
    typeof params.mapLng === 'number' &&
    Number.isFinite(params.mapLat) &&
    Number.isFinite(params.mapLng) &&
    (params.mapLat !== 0 || params.mapLng !== 0)
  ) {
    return `https://maps.google.com/maps?q=${params.mapLat},${params.mapLng}&z=15&output=embed`;
  }
  const fallbackPlace = (params.mapAlamat || params.mapNamaLokasi || '').trim();
  if (fallbackPlace) {
    return `https://maps.google.com/maps?q=${encodeURIComponent(fallbackPlace)}&z=15&output=embed`;
  }
  return '';
}

export function buildMapExternalUrl(params: {
  mapEmbedUrl?: string;
  mapLat?: number;
  mapLng?: number;
  mapNamaLokasi?: string;
  mapAlamat?: string;
}): string {
  const parsed = parseGoogleMapsInput(params.mapEmbedUrl);
  if (parsed.externalUrl) {
    return parsed.externalUrl;
  }
  const fallbackPlace = (params.mapAlamat || params.mapNamaLokasi || '').trim();
  if (fallbackPlace) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fallbackPlace)}`;
  }
  if (typeof params.mapLat === 'number' && typeof params.mapLng === 'number') {
    return `https://www.google.com/maps/search/?api=1&query=${params.mapLat},${params.mapLng}`;
  }
  return 'https://www.google.com/maps';
}
