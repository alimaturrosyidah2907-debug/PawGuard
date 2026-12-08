import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCheckinTimestamp,
  buildCheckoutTimestamp,
  buildWhatsAppLink,
  calculateBookingNightsAndCost,
  calculateLateCheckoutFee,
  calculateRefundPolicy,
  checkDailyReportCompliance,
  countActiveTabs,
  isCageConflicting,
  isUserCurrentlyOnline,
  pruneActiveTabs,
  resolveAssetUrl,
  validatePetForPackage,
} from './pawguardLogic';
import type { CageSlot, DailyReport } from '../types/pawguard';

test('calculateBookingNightsAndCost computes DP 50%, Lunas 100%, and grooming bonus accurately', () => {
  const resDP = calculateBookingNightsAndCost({
    checkinDateStr: '2026-12-10',
    checkoutDateStr: '2026-12-15',
    hargaPerMalam: 150000,
    minimalHariBonusGrooming: 5,
    jenisPembayaran: 'DP 50%',
  });
  assert.equal(resDP.valid, true);
  assert.equal(resDP.totalMalam, 5);
  assert.equal(resDP.biayaPaket, 750000);
  assert.equal(resDP.nominalWajibBayar, 375000);
  assert.equal(resDP.bonusGrooming, true);

  const resInvalid = calculateBookingNightsAndCost({
    checkinDateStr: '2026-12-10',
    checkoutDateStr: '2026-12-10',
    hargaPerMalam: 150000,
    jenisPembayaran: 'Lunas 100%',
  });
  assert.equal(resInvalid.valid, false);
});

test('isCageConflicting detects overlap, 2-hour sterilization gap, and ignores expired slot locks', () => {
  const existingCheckin = buildCheckinTimestamp('2026-12-10', '14:00').getTime();
  const existingCheckout = buildCheckoutTimestamp('2026-12-12', '12:00').getTime();
  const existingSterilEnd = existingCheckout + 2 * 3600 * 1000; // 14:00 on 2026-12-12

  const slots: CageSlot[] = [
    {
      id: 'slot-1',
      cageId: 'cage-vip-1',
      bookingId: 'b-1',
      userId: 'u-1',
      tglCheckinMs: existingCheckin,
      tglCheckoutMs: existingCheckout,
      waktuSelesaiSterilisasiMs: existingSterilEnd,
      statusBooking: 'confirmed',
    },
    {
      id: 'slot-expired',
      cageId: 'cage-vip-2',
      bookingId: 'b-2',
      userId: 'u-2',
      tglCheckinMs: existingCheckin,
      tglCheckoutMs: existingCheckout,
      waktuSelesaiSterilisasiMs: existingSterilEnd,
      statusBooking: 'pending_payment',
      expiresAtMs: 1000,
    },
  ];

  // Same-day check-in at 14:00 (right after 2h sterilization ends) is ALLOWED
  const okCheckin = buildCheckinTimestamp('2026-12-12', '14:00').getTime();
  const okCheckout = buildCheckoutTimestamp('2026-12-14', '12:00').getTime();
  assert.equal(
    isCageConflicting({
      cageId: 'cage-vip-1',
      requestedCheckinMs: okCheckin,
      requestedCheckoutMs: okCheckout,
      slots,
    }).hasConflict,
    false,
  );

  // Check-in at 13:00 inside 12:00-14:00 sterilization window MUST conflict with 'sterilisasi'
  const earlyCheckin = buildCheckinTimestamp('2026-12-12', '13:00').getTime();
  const conflictSteril = isCageConflicting({
    cageId: 'cage-vip-1',
    requestedCheckinMs: earlyCheckin,
    requestedCheckoutMs: okCheckout,
    slots,
  });
  assert.equal(conflictSteril.hasConflict, true);
  assert.equal(conflictSteril.reason, 'sterilisasi');

  // Expired pending_payment lock does not block cage-vip-2
  assert.equal(
    isCageConflicting({
      cageId: 'cage-vip-2',
      requestedCheckinMs: existingCheckin,
      requestedCheckoutMs: existingCheckout,
      slots,
      nowMs: 5000,
    }).hasConflict,
    false,
  );
});

test('calculateLateCheckoutFee applies 1h grace period, hourly fee until 16:00, and full night after 16:00', () => {
  const scheduled = new Date(2026, 11, 12, 12, 0, 0).getTime();

  // 12:45 -> 45 min late -> grace period (Rp 0)
  const grace = calculateLateCheckoutFee({
    scheduledCheckoutMs: scheduled,
    actualCheckoutMs: new Date(2026, 11, 12, 12, 45, 0).getTime(),
    toleransiTelatMenit: 60,
    jamBatasDendaHarian: '16:00',
    dendaDealPerJam: 25000,
    hargaDealPerMalam: 150000,
  });
  assert.equal(grace.tier, 'grace_period');
  assert.equal(grace.denda, 0);

  // 14:20 -> 140 min late (80 min past 60m grace = 2 billable hours) -> Rp 50,000
  const hourly = calculateLateCheckoutFee({
    scheduledCheckoutMs: scheduled,
    actualCheckoutMs: new Date(2026, 11, 12, 14, 20, 0).getTime(),
    toleransiTelatMenit: 60,
    jamBatasDendaHarian: '16:00',
    dendaDealPerJam: 25000,
    hargaDealPerMalam: 150000,
  });
  assert.equal(hourly.tier, 'hourly_fine');
  assert.equal(hourly.denda, 50000);

  // 16:15 -> past 16:00 -> 1 full extra night (Rp 150,000)
  const fullNight = calculateLateCheckoutFee({
    scheduledCheckoutMs: scheduled,
    actualCheckoutMs: new Date(2026, 11, 12, 16, 15, 0).getTime(),
    toleransiTelatMenit: 60,
    jamBatasDendaHarian: '16:00',
    dendaDealPerJam: 25000,
    hargaDealPerMalam: 150000,
  });
  assert.equal(fullNight.tier, 'extra_night');
  assert.equal(fullNight.denda, 150000);
});

test('calculateRefundPolicy enforces H-3 100%, H-1 50%, Day-H 0%', () => {
  const checkin = new Date(2026, 11, 20, 14, 0, 0).getTime();
  assert.equal(
    calculateRefundPolicy({
      checkinMs: checkin,
      cancelMs: new Date(2026, 11, 17, 10, 0, 0).getTime(),
      nominalSudahBayar: 300000,
    }).refundPercent,
    100,
  );
  assert.equal(
    calculateRefundPolicy({
      checkinMs: checkin,
      cancelMs: new Date(2026, 11, 19, 10, 0, 0).getTime(),
      nominalSudahBayar: 300000,
    }).refundPercent,
    50,
  );
  assert.equal(
    calculateRefundPolicy({
      checkinMs: checkin,
      cancelMs: new Date(2026, 11, 20, 9, 0, 0).getTime(),
      nominalSudahBayar: 300000,
    }).refundPercent,
    0,
  );
});

test('validatePetForPackage blocks Sakit Menular and checks vaccine requirements', () => {
  const sick = validatePetForPackage(
    { kondisiKesehatan: 'Sakit Menular', statusVaksin: 'Lengkap', jenisHewan: 'Kucing' },
    { syaratVaksin: 'Bebas', kategoriHewan: 'Semua', namaPaket: 'Basic' },
  );
  assert.equal(sick.eligible, false);
  assert.equal(sick.blockedContagious, true);

  const unvaxVip = validatePetForPackage(
    { kondisiKesehatan: 'Sehat', statusVaksin: 'Dosis Pertama', jenisHewan: 'Kucing' },
    { syaratVaksin: 'Wajib Vaksin Lengkap', kategoriHewan: 'Semua', namaPaket: 'VIP' },
  );
  assert.equal(unvaxVip.eligible, false);
  assert.equal(unvaxVip.blockedContagious, false);
});

test('checkDailyReportCompliance triggers alarm after 17:00 when quota is incomplete', () => {
  const reports: DailyReport[] = [
    {
      id: 'r1',
      bookingId: 'b1',
      kodeBooking: 'PG-1',
      userId: 'u1',
      petNama: 'Mochi',
      kodeKandang: 'VIP-01',
      tanggalLaporan: '2026-12-07',
      sesiKe: 1,
      statusMakan: 'Lahap',
      statusPupPipis: 'Normal',
      createdAt: '2026-12-07T10:00:00Z',
    },
  ];
  const alarm = checkDailyReportCompliance({
    bookingId: 'b1',
    todayStr: '2026-12-07',
    requiredQuota: 2,
    reports,
    localHour: 17,
  });
  assert.equal(alarm.isComplete, false);
  assert.equal(alarm.isOverdueAlarm, true);
});

test('WhatsApp normalization and online presence threshold', () => {
  const link = buildWhatsAppLink('0812-3456-7890', 'Halo PawGuard');
  assert.equal(link.startsWith('https://wa.me/6281234567890?text='), true);

  const now = Date.now();
  assert.equal(isUserCurrentlyOnline(true, new Date(now - 60_000).toISOString(), now), true);
  assert.equal(isUserCurrentlyOnline(true, new Date(now - 180_000).toISOString(), now), false);

  // Multi-tab presence: user stays online if at least 1 tab has a fresh heartbeat
  const tabs = { tab_1: now - 180_000, tab_2: now - 30_000 };
  assert.equal(countActiveTabs(tabs, now), 1);
  assert.deepEqual(pruneActiveTabs(tabs, now), { tab_2: now - 30_000 });
  assert.equal(isUserCurrentlyOnline(false, new Date(now - 180_000).toISOString(), now, tabs), true);

  // When all tabs expire or close, user is offline
  assert.equal(
    isUserCurrentlyOnline(true, new Date(now - 30_000).toISOString(), now, { tab_1: now - 180_000 }),
    false,
  );
});

test('resolveAssetUrl prefixes /src/assets paths with GitHub Pages base', () => {
  assert.equal(
    resolveAssetUrl('/src/assets/images/hero.jpg', '/PawGuard/'),
    '/PawGuard/src/assets/images/hero.jpg',
  );
  assert.equal(
    resolveAssetUrl('https://cdn.example.com/photo.jpg', '/PawGuard/'),
    'https://cdn.example.com/photo.jpg',
  );
});
