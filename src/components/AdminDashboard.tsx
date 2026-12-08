import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BedDouble,
  Bell,
  BellOff,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Database,
  FileText,
  Home,
  LayoutGrid,
  LogOut,
  MessageCircle,
  Plus,
  Printer,
  Settings,
  Shield,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, uploadMediaFile } from '../firebase-config';
import type {
  AdminRecord,
  AuditLog,
  BookingHandover,
  BookingRecord,
  CageSlot,
  CageUnit,
  CmsSettings,
  DailyReport,
  HandoverItem,
  OperationalSettings,
  PackagePlan,
  PaymentRecord,
  PetProfile,
  PetType,
  UserProfile,
} from '../types/pawguard';
import {
  buildCheckinTimestamp,
  buildCheckoutTimestamp,
  buildDailyReportWhatsAppMessage,
  buildWhatsAppLink,
  calculateBookingNightsAndCost,
  calculateLateCheckoutFee,
  checkDailyReportCompliance,
  countActiveTabs,
  formatRupiah,
  generateBookingCode,
  isCageConflicting,
  isUserCurrentlyOnline,
} from '../utils/pawguardLogic';
import { AdminMasterCmsPanel } from './AdminMasterCmsPanel';
import { useToast } from './ToastProvider';

type AdminTab =
  | 'command'
  | 'users'
  | 'cages'
  | 'bookings'
  | 'payments'
  | 'reports'
  | 'master'
  | 'cms'
  | 'audit';

interface AdminDashboardProps {
  admin: AdminRecord;
  packages: PackagePlan[];
  cages: CageUnit[];
  slots: CageSlot[];
  operational: OperationalSettings;
  cms: CmsSettings;
  onSeedInitialData: () => Promise<void>;
  onNavigateHome: () => void;
  onLogout: () => void;
}

function getTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTomorrowDateStr(): string {
  const now = new Date();
  now.setDate(now.getDate() + 1);
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function playNotificationChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Ignore autoplay restriction errors before user gesture
  }
}

const BOOKING_STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Menunggu Pembayaran',
  waiting_verification: 'Menunggu Verifikasi',
  confirmed: 'Terkonfirmasi',
  checked_in: 'Sedang Menginap',
  checked_out: 'Selesai Check-Out',
  cancelled: 'Dibatalkan',
  expired: 'Kadaluarsa',
};

export function AdminDashboard({
  admin,
  packages,
  cages,
  slots,
  operational,
  cms,
  onSeedInitialData,
  onNavigateHome,
  onLogout,
}: AdminDashboardProps) {
  const { showToast, confirmAction } = useToast();
  const [activeTab, setActiveTab] = useState<AdminTab>('command');
  const [soundEnabled, setSoundEnabled] = useState(true);

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [pets, setPets] = useState<PetProfile[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [handovers, setHandovers] = useState<BookingHandover[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [reports, setReports] = useState<DailyReport[]>([]);
  const [adminsList, setAdminsList] = useState<AdminRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const prevAlertCountRef = useRef<number | null>(null);

  // Sub-modals & Filters
  const [bookingFilter, setBookingFilter] = useState<string>('ALL');
  const [showWalkinModal, setShowWalkinModal] = useState(false);
  const [handoverBooking, setHandoverBooking] = useState<BookingRecord | null>(null);
  const [checkoutBooking, setCheckoutBooking] = useState<BookingRecord | null>(null);
  const [moveCageBooking, setMoveCageBooking] = useState<BookingRecord | null>(null);
  const [previewProofPayment, setPreviewProofPayment] = useState<PaymentRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [inspectCage, setInspectCage] = useState<CageUnit | null>(null);

  // Walk-In Modal State
  const [wiUserNama, setWiUserNama] = useState('');
  const [wiWhatsapp, setWiWhatsapp] = useState('');
  const [wiPetNama, setWiPetNama] = useState('');
  const [wiPetJenis, setWiPetJenis] = useState<PetType>('Kucing');
  const [wiPackageId, setWiPackageId] = useState('');
  const [wiCageId, setWiCageId] = useState('');
  const [wiCheckin, setWiCheckin] = useState(getTodayDateStr);
  const [wiCheckout, setWiCheckout] = useState(getTomorrowDateStr);
  const [wiPayMode, setWiPayMode] = useState<'DP 50%' | 'Lunas 100%'>('Lunas 100%');
  const [wiSaving, setWiSaving] = useState(false);

  // Handover Modal State
  const [hoCondition, setHoCondition] = useState('Sehat, aktif, nafsu makan baik');
  const [hoItems, setHoItems] = useState<HandoverItem[]>([
    { namaBarang: 'Pakan Pribadi', jumlah: 1, keterangan: 'Takaran sesuai label' },
  ]);
  const [hoPhotoUrl, setHoPhotoUrl] = useState('');
  const [hoUploading, setHoUploading] = useState(false);

  // Move Cage State
  const [targetMoveCageId, setTargetMoveCageId] = useState('');

  // Check-Out Settlement Modal State
  const [coActualTime, setCoActualTime] = useState(() => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  });
  const [coPaymentMethod, setCoPaymentMethod] = useState('Tunai Kasir / QRIS');
  const [coReceiptBooking, setCoReceiptBooking] = useState<{
    booking: BookingRecord;
    denda: number;
    paidNow: number;
    actualCheckoutIso: string;
    lateNote: string;
  } | null>(null);

  // Daily Report Form State
  const [repEditId, setRepEditId] = useState('');
  const [repBookingId, setRepBookingId] = useState('');
  const [repSesi, setRepSesi] = useState(1);
  const [repMakan, setRepMakan] = useState<DailyReport['statusMakan']>('Lahap');
  const [repPup, setRepPup] = useState<DailyReport['statusPupPipis']>('Normal');
  const [repNotes, setRepNotes] = useState('');
  const [repMediaUrl, setRepMediaUrl] = useState('');
  const [repMediaType, setRepMediaType] = useState<'image' | 'video'>('image');
  const [repUploading, setRepUploading] = useState(false);

  const writeAudit = async (
    aksi: AuditLog['aksi'],
    modul: string,
    targetId: string,
    ringkasanPerubahan: string,
  ) => {
    const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await setDoc(doc(db, 'audit_logs', id), {
        id,
        adminId: admin.uid,
        adminNama: admin.namaAdmin,
        aksi,
        modul,
        targetId,
        ringkasanPerubahan,
        timestamp: new Date().toISOString(),
      });
    } catch {
      // Non-blocking audit log write
    }
  };

  useEffect(() => {
    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), limit(150)),
      (snap) => setUsers(snap.docs.map((d) => d.data() as UserProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'users'),
    );

    const unsubPets = onSnapshot(
      query(collection(db, 'pets'), limit(250)),
      (snap) => setPets(snap.docs.map((d) => d.data() as PetProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'pets'),
    );

    const unsubBookings = onSnapshot(
      query(collection(db, 'bookings'), orderBy('createdAt', 'desc'), limit(200)),
      (snap) => setBookings(snap.docs.map((d) => d.data() as BookingRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'bookings'),
    );

    const unsubHandovers = onSnapshot(
      query(collection(db, 'booking_handovers'), limit(150)),
      (snap) => setHandovers(snap.docs.map((d) => d.data() as BookingHandover)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'booking_handovers'),
    );

    const unsubPayments = onSnapshot(
      query(collection(db, 'payments'), orderBy('createdAt', 'desc'), limit(200)),
      (snap) => setPayments(snap.docs.map((d) => d.data() as PaymentRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments'),
    );

    const unsubReports = onSnapshot(
      query(collection(db, 'daily_reports'), orderBy('createdAt', 'desc'), limit(200)),
      (snap) => setReports(snap.docs.map((d) => d.data() as DailyReport)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'daily_reports'),
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(50)),
      (snap) => setAdminsList(snap.docs.map((d) => d.data() as AdminRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'admins'),
    );

    const unsubAudit = onSnapshot(
      query(collection(db, 'audit_logs'), orderBy('timestamp', 'desc'), limit(150)),
      (snap) => setAuditLogs(snap.docs.map((d) => d.data() as AuditLog)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'audit_logs'),
    );

    return () => {
      unsubUsers();
      unsubPets();
      unsubBookings();
      unsubHandovers();
      unsubPayments();
      unsubReports();
      unsubAdmins();
      unsubAudit();
    };
  }, []);

  // Subtle Web Audio notification when new bookings or payment proofs arrive
  const waitingVerifyCount = useMemo(
    () => payments.filter((p) => p.statusVerifikasi === 'pending').length,
    [payments],
  );
  const pendingBookingsCount = useMemo(
    () => bookings.filter((b) => b.statusBooking === 'pending_payment' || b.statusBooking === 'waiting_verification').length,
    [bookings],
  );

  useEffect(() => {
    const combined = waitingVerifyCount + pendingBookingsCount;
    if (prevAlertCountRef.current !== null && combined > prevAlertCountRef.current) {
      if (soundEnabled) playNotificationChime();
      showToast('Ada aktivitas booking atau bukti pembayaran baru masuk!', 'info');
    }
    prevAlertCountRef.current = combined;
  }, [waitingVerifyCount, pendingBookingsCount, soundEnabled, showToast]);

  const todayStr = getTodayDateStr();
  const localHour = new Date().getHours();

  // KPIs
  const kpis = useMemo(() => {
    const nowMs = Date.now();
    const onlineUsers = users.filter((u) =>
      isUserCurrentlyOnline(u.isOnline, u.lastActiveAt, nowMs, u.activeTabs),
    ).length;
    const readyCages = cages.filter((c) => {
      if (!c.isActive || c.statusFisik !== 'ready') return false;
      const busy = slots.some(
        (s) =>
          s.cageId === c.id &&
          ['confirmed', 'checked_in', 'waiting_verification'].includes(s.statusBooking) &&
          s.tglCheckinMs <= nowMs &&
          s.waktuSelesaiSterilisasiMs > nowMs,
      );
      return !busy;
    }).length;
    const checkinToday = bookings.filter((b) => b.tglCheckin === todayStr && ['confirmed', 'checked_in'].includes(b.statusBooking)).length;
    const checkoutToday = bookings.filter((b) => b.tglCheckout === todayStr && b.statusBooking === 'checked_in').length;
    const verifiedRevenue = payments
      .filter((p) => p.statusVerifikasi === 'verified')
      .reduce((acc, p) => acc + (p.nominal || 0), 0);

    return {
      onlineUsers,
      readyCages,
      checkinToday,
      checkoutToday,
      waitingVerifyCount,
      verifiedRevenue,
    };
  }, [users, cages, slots, bookings, payments, todayStr, waitingVerifyCount]);

  // Compliance Alarm for active checked_in pets
  const checkedInBookings = useMemo(
    () => bookings.filter((b) => b.statusBooking === 'checked_in'),
    [bookings],
  );

  const complianceList = useMemo(() => {
    return checkedInBookings.map((b) => {
      const pkg = packages.find((p) => p.id === b.packageId);
      const requiredQuota = pkg?.kuotaReportHarian || 1;
      const status = checkDailyReportCompliance({
        bookingId: b.id,
        todayStr,
        requiredQuota,
        reports,
        localHour,
      });
      return { booking: b, status };
    });
  }, [checkedInBookings, packages, todayStr, reports, localHour]);

  const overdueAlarmsCount = complianceList.filter((item) => item.status.isOverdueAlarm).length;

  // Walk-In Cost & Available Cages
  const activePackages = useMemo(() => packages.filter((p) => p.isActive), [packages]);
  const selectedWiPackage = useMemo(
    () => activePackages.find((p) => p.id === wiPackageId) || activePackages[0] || null,
    [activePackages, wiPackageId],
  );

  const wiAvailableCages = useMemo(() => {
    if (!selectedWiPackage || !wiCheckin || !wiCheckout) return [];
    const checkinMs = buildCheckinTimestamp(wiCheckin, operational.jamCheckinDefault).getTime();
    const checkoutMs = buildCheckoutTimestamp(wiCheckout, operational.jamCheckoutDefault).getTime();
    return cages.filter((c) => {
      if (!c.isActive || c.statusFisik !== 'ready') return false;
      if (c.packageId !== selectedWiPackage.id) return false;
      if (wiPetJenis !== 'Lainnya' && c.jenisHewan !== wiPetJenis) return false;
      const conflict = isCageConflicting({
        cageId: c.id,
        requestedCheckinMs: checkinMs,
        requestedCheckoutMs: checkoutMs,
        jedaSterilisasiJam: operational.jedaSterilisasiJam,
        slots,
      });
      return !conflict.hasConflict;
    });
  }, [cages, selectedWiPackage, wiCheckin, wiCheckout, wiPetJenis, operational, slots]);

  const wiCost = useMemo(() => {
    if (!selectedWiPackage) return null;
    return calculateBookingNightsAndCost({
      checkinDateStr: wiCheckin,
      checkoutDateStr: wiCheckout,
      hargaPerMalam: selectedWiPackage.hargaPerMalam,
      minimalHariBonusGrooming: selectedWiPackage.minimalHariBonusGrooming,
      jenisPembayaran: wiPayMode,
    });
  }, [selectedWiPackage, wiCheckin, wiCheckout, wiPayMode]);

  const handleCreateWalkinBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWiPackage || !wiCost?.valid) {
      showToast('Periksa tanggal check-in dan check-out.', 'error');
      return;
    }
    const chosenCage = wiAvailableCages.find((c) => c.id === wiCageId) || wiAvailableCages[0];
    if (!chosenCage) {
      showToast('Tidak ada kandang kosong untuk tanggal dan paket ini.', 'error');
      return;
    }

    setWiSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const walkinUserId = `walkin_${Date.now()}`;
      const petId = `pet_${Date.now()}`;
      const bookingId = `bkg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const paymentId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const kodeBooking = generateBookingCode();
      const checkinMs = buildCheckinTimestamp(wiCheckin, operational.jamCheckinDefault).getTime();
      const checkoutMs = buildCheckoutTimestamp(wiCheckout, operational.jamCheckoutDefault).getTime();
      const sterilMs = checkoutMs + (operational.jedaSterilisasiJam || 2) * 3600 * 1000;

      const batch = writeBatch(db);

      const petDoc: PetProfile = {
        id: petId,
        userId: walkinUserId,
        userNama: wiUserNama.trim(),
        namaHewan: wiPetNama.trim(),
        jenisHewan: wiPetJenis,
        statusVaksin: 'Minimal Dosis 1' === selectedWiPackage.syaratVaksin ? 'Dosis Pertama' : 'Lengkap',
        kondisiKesehatan: 'Sehat',
        karakter: 'Ramah',
        createdAt: nowIso,
      };
      batch.set(doc(db, 'pets', petId), petDoc);

      const bookingDoc: BookingRecord = {
        id: bookingId,
        kodeBooking,
        userId: walkinUserId,
        userNama: wiUserNama.trim(),
        userWhatsapp: wiWhatsapp.trim(),
        petId,
        petNama: wiPetNama.trim(),
        petJenis: wiPetJenis,
        cageId: chosenCage.id,
        kodeKandang: chosenCage.kodeKandang,
        packageId: selectedWiPackage.id,
        namaPaket: selectedWiPackage.namaPaket,
        hargaDealPerMalam: selectedWiPackage.hargaPerMalam,
        dendaDealPerJam: selectedWiPackage.dendaPerJam,
        tglCheckin: wiCheckin,
        tglCheckout: wiCheckout,
        waktuSelesaiSterilisasi: new Date(sterilMs).toISOString(),
        totalMalam: wiCost.totalMalam,
        biayaPaket: wiCost.biayaPaket,
        biayaTambahan: 0,
        dendaKeterlambatan: 0,
        totalTagihan: wiCost.biayaPaket,
        jenisPembayaran: wiPayMode,
        nominalWajibBayar: wiCost.nominalWajibBayar,
        nominalSudahBayar: wiCost.nominalWajibBayar,
        sisaTagihan: wiCost.biayaPaket - wiCost.nominalWajibBayar,
        statusBooking: 'confirmed',
        catatanUser: 'Booking Walk-In via Kasir Admin',
        createdAt: nowIso,
      };
      batch.set(doc(db, 'bookings', bookingId), bookingDoc);

      const slotId = `slot_${bookingId}`;
      const slotDoc: CageSlot = {
        id: slotId,
        cageId: chosenCage.id,
        bookingId,
        userId: walkinUserId,
        tglCheckinMs: checkinMs,
        tglCheckoutMs: checkoutMs,
        waktuSelesaiSterilisasiMs: sterilMs,
        statusBooking: 'confirmed',
      };
      batch.set(doc(db, 'cage_slots', slotId), slotDoc);

      const payDoc: PaymentRecord = {
        id: paymentId,
        bookingId,
        kodeBooking,
        userId: walkinUserId,
        userNama: wiUserNama.trim(),
        tahapBayar: wiPayMode === 'DP 50%' ? 'DP' : 'Pelunasan',
        metodeBayar: 'Walk-In Kasir',
        nominal: wiCost.nominalWajibBayar,
        statusVerifikasi: 'verified',
        verifiedByAdminId: admin.uid,
        verifiedByAdminNama: admin.namaAdmin,
        createdAt: nowIso,
        verifiedAt: nowIso,
      };
      batch.set(doc(db, 'payments', paymentId), payDoc);

      await batch.commit();
      await writeAudit('CREATE', 'Booking Walk-In', bookingId, `Buat booking walk-in ${kodeBooking} (${wiPetNama} di ${chosenCage.kodeKandang})`);
      showToast(`Booking Walk-In ${kodeBooking} berhasil dibuat & kandang ${chosenCage.kodeKandang} terkunci.`, 'success');
      setShowWalkinModal(false);
      setWiUserNama('');
      setWiWhatsapp('');
      setWiPetNama('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'bookings/walkin');
    } finally {
      setWiSaving(false);
    }
  };

  const handleConfirmCheckinHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoverBooking) return;
    const validItems = hoItems.filter((it) => it.namaBarang.trim().length > 0);
    const handoverId = `ho_${handoverBooking.id}`;
    const nowIso = new Date().toISOString();

    try {
      const batch = writeBatch(db);
      const hoPayload: BookingHandover = {
        id: handoverId,
        bookingId: handoverBooking.id,
        kodeBooking: handoverBooking.kodeBooking,
        daftarBarang: validItems,
        ...(hoPhotoUrl ? { fotoBarangUrl: hoPhotoUrl } : {}),
        kondisiFisikMasuk: hoCondition.trim(),
        dicatatOlehAdminId: admin.uid,
        dicatatOlehNama: admin.namaAdmin,
        createdAt: nowIso,
      };
      batch.set(doc(db, 'booking_handovers', handoverId), hoPayload);
      batch.update(doc(db, 'bookings', handoverBooking.id), {
        statusBooking: 'checked_in',
        waktuCheckinAktual: nowIso,
      });
      const slotId = slots.find((s) => s.bookingId === handoverBooking.id)?.id || `slot_${handoverBooking.id}`;
      batch.update(doc(db, 'cage_slots', slotId), {
        statusBooking: 'checked_in',
      });
      await batch.commit();

      await writeAudit(
        'UPDATE',
        'Check-In & Handover',
        handoverBooking.id,
        `Check-in ${handoverBooking.kodeBooking} (${handoverBooking.petNama}) dengan ${validItems.length} item barang.`,
      );
      showToast(`${handoverBooking.petNama} resmi Check-In!`, 'success');
      setHandoverBooking(null);
      setHoPhotoUrl('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `booking_handovers/${handoverId}`);
    }
  };

  // Checkout Fee Preview
  const checkoutFeePreview = useMemo(() => {
    if (!checkoutBooking) return null;
    const scheduledMs = buildCheckoutTimestamp(
      checkoutBooking.tglCheckout,
      operational.jamCheckoutDefault,
    ).getTime();
    const [hh, mm] = coActualTime.split(':').map(Number);
    const now = new Date();
    const actualDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      Number.isFinite(hh) ? hh : now.getHours(),
      Number.isFinite(mm) ? mm : now.getMinutes(),
      0,
      0,
    );
    const fee = calculateLateCheckoutFee({
      scheduledCheckoutMs: scheduledMs,
      actualCheckoutMs: actualDate.getTime(),
      toleransiTelatMenit: operational.toleransiTelatMenit,
      jamBatasDendaHarian: operational.jamBatasDendaHarian,
      dendaDealPerJam: checkoutBooking.dendaDealPerJam,
      hargaDealPerMalam: checkoutBooking.hargaDealPerMalam,
    });
    const baseRemaining = checkoutBooking.sisaTagihan ?? Math.max(0, checkoutBooking.totalTagihan - (checkoutBooking.nominalSudahBayar || 0));
    return {
      fee,
      actualDate,
      baseRemaining,
      grandRemaining: baseRemaining + fee.denda,
    };
  }, [checkoutBooking, coActualTime, operational]);

  const handleFinalizeCheckout = async () => {
    if (!checkoutBooking || !checkoutFeePreview) return;
    const nowMs = checkoutFeePreview.actualDate.getTime();
    const nowIso = checkoutFeePreview.actualDate.toISOString();
    const sterilMs = nowMs + (operational.jedaSterilisasiJam || 2) * 3600 * 1000;
    const newTotalTagihan = (checkoutBooking.biayaPaket || checkoutBooking.totalTagihan) + (checkoutBooking.biayaTambahan || 0) + checkoutFeePreview.fee.denda;
    const alreadyPaid = checkoutBooking.nominalSudahBayar || 0;
    const paidAtCheckout = checkoutFeePreview.grandRemaining;

    try {
      const batch = writeBatch(db);
      if (paidAtCheckout > 0) {
        const payId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const payDoc: PaymentRecord = {
          id: payId,
          bookingId: checkoutBooking.id,
          kodeBooking: checkoutBooking.kodeBooking,
          userId: checkoutBooking.userId,
          userNama: checkoutBooking.userNama || '',
          tahapBayar: checkoutFeePreview.fee.denda > 0 ? 'Denda' : 'Pelunasan',
          metodeBayar: coPaymentMethod,
          nominal: paidAtCheckout,
          statusVerifikasi: 'verified',
          verifiedByAdminId: admin.uid,
          verifiedByAdminNama: admin.namaAdmin,
          createdAt: nowIso,
          verifiedAt: nowIso,
        };
        batch.set(doc(db, 'payments', payId), payDoc);
      }

      batch.update(doc(db, 'bookings', checkoutBooking.id), {
        statusBooking: 'checked_out',
        waktuCheckoutAktual: nowIso,
        waktuSelesaiSterilisasi: new Date(sterilMs).toISOString(),
        dendaKeterlambatan: checkoutFeePreview.fee.denda,
        totalTagihan: newTotalTagihan,
        nominalSudahBayar: alreadyPaid + paidAtCheckout,
        sisaTagihan: 0,
      });

      const slotId = slots.find((s) => s.bookingId === checkoutBooking.id)?.id || `slot_${checkoutBooking.id}`;
      batch.update(doc(db, 'cage_slots', slotId), {
        statusBooking: 'checked_out',
        tglCheckoutMs: nowMs,
        waktuSelesaiSterilisasiMs: sterilMs,
      });

      await batch.commit();
      await writeAudit(
        'UPDATE',
        'Check-Out & Denda',
        checkoutBooking.id,
        `Check-out ${checkoutBooking.kodeBooking}. Denda: ${formatRupiah(checkoutFeePreview.fee.denda)}. Sterilisasi 2 jam dimulai.`,
      );
      showToast(`Check-out ${checkoutBooking.kodeBooking} selesai. Masa sterilisasi 2 jam aktif.`, 'success');

      setCoReceiptBooking({
        booking: {
          ...checkoutBooking,
          dendaKeterlambatan: checkoutFeePreview.fee.denda,
          totalTagihan: newTotalTagihan,
          nominalSudahBayar: alreadyPaid + paidAtCheckout,
          sisaTagihan: 0,
        },
        denda: checkoutFeePreview.fee.denda,
        paidNow: paidAtCheckout,
        actualCheckoutIso: nowIso,
        lateNote: checkoutFeePreview.fee.keterangan,
      });
      setCheckoutBooking(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `bookings/${checkoutBooking.id}`);
    }
  };

  const handleEmergencyMoveCage = async () => {
    if (!moveCageBooking || !targetMoveCageId) return;
    const newCage = cages.find((c) => c.id === targetMoveCageId);
    if (!newCage) return;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', moveCageBooking.id), {
        cageId: newCage.id,
        kodeKandang: newCage.kodeKandang,
      });
      const slotId = slots.find((s) => s.bookingId === moveCageBooking.id)?.id || `slot_${moveCageBooking.id}`;
      batch.update(doc(db, 'cage_slots', slotId), {
        cageId: newCage.id,
      });
      await batch.commit();

      await writeAudit(
        'UPDATE',
        'Pindah Kandang',
        moveCageBooking.id,
        `Pindahkan ${moveCageBooking.kodeBooking} dari ${moveCageBooking.kodeKandang} ke ${newCage.kodeKandang}.`,
      );
      showToast(`Kandang dipindahkan ke ${newCage.kodeKandang}.`, 'success');
      setMoveCageBooking(null);
      setTargetMoveCageId('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `bookings/${moveCageBooking.id}`);
    }
  };

  const handleVerifyPayment = async (payment: PaymentRecord, approve: boolean) => {
    const relatedBooking = bookings.find((b) => b.id === payment.bookingId);
    if (!relatedBooking) {
      showToast('Data booking terkait tidak ditemukan.', 'error');
      return;
    }

    const nowIso = new Date().toISOString();
    try {
      const batch = writeBatch(db);
      if (approve) {
        const nextPaid = (relatedBooking.nominalSudahBayar || 0) + payment.nominal;
        const nextRemaining = Math.max(0, relatedBooking.totalTagihan - nextPaid);
        const nextBookingStatus =
          relatedBooking.statusBooking === 'pending_payment' || relatedBooking.statusBooking === 'waiting_verification'
            ? 'confirmed'
            : relatedBooking.statusBooking;

        batch.update(doc(db, 'payments', payment.id), {
          statusVerifikasi: 'verified',
          verifiedByAdminId: admin.uid,
          verifiedByAdminNama: admin.namaAdmin,
          verifiedAt: nowIso,
        });
        batch.update(doc(db, 'bookings', relatedBooking.id), {
          nominalSudahBayar: nextPaid,
          sisaTagihan: nextRemaining,
          statusBooking: nextBookingStatus,
        });
        const slotId = slots.find((s) => s.bookingId === relatedBooking.id)?.id || `slot_${relatedBooking.id}`;
        batch.update(doc(db, 'cage_slots', slotId), {
          statusBooking: nextBookingStatus,
        });
        await batch.commit();

        await writeAudit(
          'VERIFY',
          'Verifikasi Pembayaran',
          payment.id,
          `Setujui ${payment.tahapBayar} ${formatRupiah(payment.nominal)} untuk ${payment.kodeBooking}.`,
        );
        showToast(`Pembayaran ${payment.kodeBooking} disetujui!`, 'success');
      } else {
        if (!rejectReason.trim()) {
          showToast('Isi alasan penolakan bukti transfer.', 'error');
          return;
        }
        batch.update(doc(db, 'payments', payment.id), {
          statusVerifikasi: 'rejected',
          alasanPenolakan: rejectReason.trim(),
          verifiedByAdminId: admin.uid,
          verifiedByAdminNama: admin.namaAdmin,
          verifiedAt: nowIso,
        });
        if (relatedBooking.statusBooking === 'waiting_verification') {
          const slotId = slots.find((s) => s.bookingId === relatedBooking.id)?.id || `slot_${relatedBooking.id}`;
          batch.update(doc(db, 'bookings', relatedBooking.id), {
            statusBooking: 'pending_payment',
          });
          batch.update(doc(db, 'cage_slots', slotId), {
            statusBooking: 'pending_payment',
          });
        }
        await batch.commit();

        await writeAudit(
          'VERIFY',
          'Verifikasi Pembayaran',
          payment.id,
          `Tolak bukti ${payment.kodeBooking}: ${rejectReason.trim()}`,
        );
        showToast(`Bukti pembayaran ${payment.kodeBooking} ditolak.`, 'info');
      }
      setPreviewProofPayment(null);
      setRejectReason('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `payments/${payment.id}`);
    }
  };

  const handleSaveDailyReport = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBooking = checkedInBookings.find((b) => b.id === repBookingId) || checkedInBookings[0];
    if (!targetBooking) {
      showToast('Pilih booking yang berstatus Sedang Menginap.', 'error');
      return;
    }

    const id = repEditId || `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const payload: DailyReport = {
      id,
      bookingId: targetBooking.id,
      kodeBooking: targetBooking.kodeBooking,
      userId: targetBooking.userId,
      petNama: targetBooking.petNama || 'Anabul',
      kodeKandang: targetBooking.kodeKandang || '-',
      tanggalLaporan: todayStr,
      sesiKe: Number(repSesi),
      statusMakan: repMakan,
      statusPupPipis: repPup,
      catatanAktivitas: repNotes.trim(),
      ...(repMediaUrl ? { mediaUrl: repMediaUrl, tipeMedia: repMediaType } : {}),
      diinputOlehAdminId: admin.uid,
      diinputOlehAdminNama: admin.namaAdmin,
      createdAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'daily_reports', id), payload);
      await writeAudit(
        repEditId ? 'UPDATE' : 'CREATE',
        'Daily Report Card',
        id,
        `Kirim laporan sesi ${payload.sesiKe} untuk ${payload.petNama} (${payload.kodeBooking}).`,
      );
      showToast(`Daily Report Sesi #${payload.sesiKe} untuk ${payload.petNama} tersimpan.`, 'success');
      setRepEditId('');
      setRepNotes('');
      setRepMediaUrl('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `daily_reports/${id}`);
    }
  };

  const handleDeleteDailyReport = async (report: DailyReport) => {
    const ok = await confirmAction({
      title: 'Hapus Laporan Harian?',
      description: `Hapus Daily Report sesi #${report.sesiKe} untuk ${report.petNama}?`,
      confirmLabel: 'Hapus',
      danger: true,
    });
    if (!ok) return;
    await deleteDoc(doc(db, 'daily_reports', report.id));
    await writeAudit('DELETE', 'Daily Report Card', report.id, `Hapus laporan ${report.petNama} sesi ${report.sesiKe}`);
    showToast('Laporan dihapus.', 'info');
  };

  const filteredBookings = useMemo(() => {
    if (bookingFilter === 'ALL') return bookings;
    return bookings.filter((b) => b.statusBooking === bookingFilter);
  }, [bookings, bookingFilter]);

  const navItems: { id: AdminTab; label: string; icon: typeof Activity; badge?: number }[] = [
    { id: 'command', label: 'Command Center', icon: Activity, badge: overdueAlarmsCount || undefined },
    { id: 'users', label: 'Monitoring User', icon: Users, badge: kpis.onlineUsers || undefined },
    { id: 'cages', label: 'Okupansi Kandang', icon: BedDouble },
    { id: 'bookings', label: 'Booking & In/Out', icon: ClipboardCheck, badge: pendingBookingsCount || undefined },
    { id: 'payments', label: 'Verifikasi Bayar', icon: CreditCard, badge: waitingVerifyCount || undefined },
    { id: 'reports', label: 'Daily Report', icon: Camera },
    { id: 'master', label: 'Master & Admin', icon: LayoutGrid },
    { id: 'cms', label: 'CMS & Aturan', icon: Settings },
    { id: 'audit', label: 'Audit Log', icon: FileText },
  ];

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-stone-900 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="lg:w-64 bg-stone-900 text-stone-200 shrink-0 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-stone-800">
        <div>
          <div className="p-5 border-b border-stone-800 flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-teal-400">
                <Shield className="w-5 h-5" />
                <span className="font-display font-extrabold text-white text-lg">PawGuard Admin</span>
              </div>
              <p className="text-xs text-stone-400 mt-0.5 truncate">{admin.namaAdmin}</p>
            </div>
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              title={soundEnabled ? 'Matikan suara notifikasi' : 'Aktifkan suara notifikasi'}
              className="p-2 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300"
            >
              {soundEnabled ? <Bell className="w-4 h-4 text-amber-400" /> : <BellOff className="w-4 h-4" />}
            </button>
          </div>

          <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono-nums font-bold bg-amber-500 text-stone-950 rounded-md">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-stone-800 flex lg:flex-col gap-2">
          <button
            type="button"
            onClick={onNavigateHome}
            className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold bg-stone-800 hover:bg-stone-700 text-stone-200 rounded-xl"
          >
            <Home className="w-4 h-4" />
            Lihat Web Publik
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold bg-red-900/60 hover:bg-red-800 text-red-100 rounded-xl"
          >
            <LogOut className="w-4 h-4" />
            Keluar 2FA
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
        {/* COMMAND CENTER */}
        {activeTab === 'command' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-extrabold text-stone-900 font-display">Command Center Operasional</h1>
                <p className="text-sm text-stone-600">
                  Pantauan real-time okupansi, pengguna online, dan kepatuhan laporan harian.
                </p>
              </div>
              {packages.length === 0 && (
                <button
                  type="button"
                  onClick={onSeedInitialData}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-amber-600 rounded-xl hover:bg-amber-700"
                >
                  <Database className="w-4 h-4" />
                  Inisialisasi Data Paket & Kandang Awal
                </button>
              )}
            </div>

            {/* 6 KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-stone-500">User Sedang Online</p>
                <p className="text-3xl font-extrabold font-mono-nums text-teal-800 mt-1">{kpis.onlineUsers}</p>
                <p className="text-xs text-stone-500 mt-1">Dari {users.length} akun terdaftar</p>
              </div>
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-stone-500">Kandang Ready Saat Ini</p>
                <p className="text-3xl font-extrabold font-mono-nums text-stone-900 mt-1">{kpis.readyCages}</p>
                <p className="text-xs text-stone-500 mt-1">Dari {cages.filter((c) => c.isActive).length} unit aktif</p>
              </div>
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-stone-500">Check-In & Check-Out Hari Ini</p>
                <p className="text-3xl font-extrabold font-mono-nums text-stone-900 mt-1">
                  {kpis.checkinToday} / {kpis.checkoutToday}
                </p>
                <p className="text-xs text-stone-500 mt-1">Tanggal {todayStr}</p>
              </div>
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-stone-500">Antrean Verifikasi Transfer</p>
                <p className="text-3xl font-extrabold font-mono-nums text-amber-700 mt-1">{kpis.waitingVerifyCount}</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('payments')}
                  className="text-xs font-semibold text-teal-700 hover:underline mt-1"
                >
                  Buka Kasir Verifikasi →
                </button>
              </div>
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-stone-500">Pendapatan Terverifikasi</p>
                <p className="text-2xl font-extrabold font-mono-nums text-teal-800 mt-1">
                  {formatRupiah(kpis.verifiedRevenue)}
                </p>
                <p className="text-xs text-stone-500 mt-1">Akumulasi pembayaran disetujui</p>
              </div>
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs font-semibold text-stone-500">Sedang Menginap Aktif</p>
                <p className="text-3xl font-extrabold font-mono-nums text-stone-900 mt-1">{checkedInBookings.length}</p>
                <p className="text-xs text-stone-500 mt-1">Wajib Daily Report sesuai kuota</p>
              </div>
            </div>

            {/* Daily Report Compliance Alarm */}
            <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-stone-900">
                    Alarm Kepatuhan Daily Report Card ({todayStr})
                  </h2>
                  <p className="text-xs text-stone-500">
                    Otomatis memicu peringatan merah setelah pukul 17:00 WIB jika kuota laporan anabul hari ini belum terpenuhi.
                  </p>
                </div>
                {overdueAlarmsCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">
                    <AlertTriangle className="w-4 h-4" />
                    {overdueAlarmsCount} Hewan Lewat Batas 17:00 WIB
                  </span>
                )}
              </div>

              {complianceList.length === 0 ? (
                <p className="text-sm text-stone-500 bg-[#FAF9F6] p-4 rounded-xl border border-stone-200">
                  Belum ada hewan dengan status Sedang Menginap saat ini.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {complianceList.map(({ booking, status }) => (
                    <div
                      key={booking.id}
                      className={`p-4 rounded-xl border flex items-center justify-between gap-3 ${
                        status.isOverdueAlarm
                          ? 'bg-red-50 border-red-300'
                          : status.isComplete
                            ? 'bg-teal-50 border-teal-200'
                            : 'bg-[#FAF9F6] border-stone-200'
                      }`}
                    >
                      <div>
                        <p className="font-bold text-stone-900 text-sm">
                          {booking.petNama} · <span className="font-mono-nums">{booking.kodeKandang}</span>
                        </p>
                        <p className="text-xs text-stone-600">
                          {booking.namaPaket} · Pemilik: {booking.userNama}
                        </p>
                        <p className={`text-xs font-semibold mt-1 ${status.isOverdueAlarm ? 'text-red-700' : 'text-stone-700'}`}>
                          Progres Hari Ini: {status.submittedToday} / {status.requiredQuota} sesi{' '}
                          {status.isOverdueAlarm ? '(TERLAMBAT!)' : status.isComplete ? '(Lengkap)' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRepBookingId(booking.id);
                          setRepSesi(Math.min(status.requiredQuota, status.submittedToday + 1));
                          setActiveTab('reports');
                        }}
                        className="px-3 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 shrink-0"
                      >
                        Input Laporan
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* USER MONITORING */}
        {activeTab === 'users' && (
          <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
            <div>
              <h1 className="text-xl font-extrabold text-stone-900 font-display">Monitoring User Login Real-Time</h1>
              <p className="text-xs text-stone-500">
                Status ONLINE terdeteksi dari detak jantung aktivitas setiap 30 detik dan diperbarui otomatis via onSnapshot.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-stone-500 border-b border-stone-200">
                  <tr>
                    <th className="py-2.5 pr-4">Pelanggan</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">WhatsApp</th>
                    <th className="py-2.5 pr-4">Terakhir Aktif</th>
                    <th className="py-2.5 pr-4">Login</th>
                    <th className="py-2.5">Hewan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {users.map((u) => {
                    const nowMs = Date.now();
                    const online = isUserCurrentlyOnline(u.isOnline, u.lastActiveAt, nowMs, u.activeTabs);
                    const tabCount = countActiveTabs(u.activeTabs, nowMs);
                    const petCount = pets.filter((p) => p.userId === u.uid).length;
                    return (
                      <tr key={u.uid}>
                        <td className="py-3 pr-4">
                          <div className="flex items-center gap-2.5">
                            {u.fotoProfil ? (
                              <img src={u.fotoProfil} alt={u.namaLengkap} className="w-8 h-8 rounded-full object-cover" />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-xs">
                                {u.namaLengkap?.slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div>
                              <p className="font-semibold text-stone-900">{u.namaLengkap}</p>
                              <p className="text-xs text-stone-500">{u.email}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-bold rounded ${
                              online ? 'bg-teal-100 text-teal-800' : 'bg-stone-100 text-stone-600'
                            }`}
                          >
                            {online ? (tabCount > 1 ? `ONLINE (${tabCount} tab)` : 'ONLINE') : 'OFFLINE'}
                          </span>
                        </td>
                        <td className="py-3 pr-4 font-mono-nums text-xs">
                          {u.noWhatsapp ? (
                            <a
                              href={buildWhatsAppLink(u.noWhatsapp, `Halo Kak ${u.namaLengkap} dari PawGuard Pet Hotel.`)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-teal-700 hover:underline"
                            >
                              {u.noWhatsapp}
                            </a>
                          ) : (
                            <span className="text-stone-400">Belum diisi</span>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-xs font-mono-nums text-stone-600">
                          {u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleString('id-ID') : '-'}
                        </td>
                        <td className="py-3 pr-4 font-mono-nums text-xs">{u.totalLogin}x</td>
                        <td className="py-3 font-mono-nums text-xs font-semibold">{petCount} anabul</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* VISUAL CAGE OCCUPANCY GRID */}
        {activeTab === 'cages' && (
          <section className="space-y-4">
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-extrabold text-stone-900 font-display">Peta Okupansi Kandang Real-Time</h1>
                  <p className="text-xs text-stone-500">Klik kartu kandang untuk melihat penghuni saat ini atau ubah status Maintenance.</p>
                </div>
                <div className="flex flex-wrap gap-3 text-xs font-semibold">
                  <span className="text-teal-700">● Tersedia</span>
                  <span className="text-red-700">● Terisi</span>
                  <span className="text-amber-700">● Sterilisasi 2 Jam</span>
                  <span className="text-stone-500">● Maintenance</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {cages.filter((c) => c.isActive).map((c) => {
                  const nowMs = Date.now();
                  const activeSlot = slots.find(
                    (s) =>
                      s.cageId === c.id &&
                      ['confirmed', 'checked_in', 'waiting_verification', 'pending_payment'].includes(s.statusBooking) &&
                      s.tglCheckinMs <= nowMs &&
                      s.waktuSelesaiSterilisasiMs > nowMs,
                  );
                  const sterilSlot = slots.find(
                    (s) =>
                      s.cageId === c.id &&
                      s.statusBooking === 'checked_out' &&
                      s.waktuSelesaiSterilisasiMs > nowMs,
                  );

                  let visualState: 'maintenance' | 'occupied' | 'steril' | 'ready' = 'ready';
                  if (c.statusFisik === 'maintenance') visualState = 'maintenance';
                  else if (activeSlot) visualState = 'occupied';
                  else if (sterilSlot) visualState = 'steril';

                  const occupantBooking = activeSlot
                    ? bookings.find((b) => b.id === activeSlot.bookingId)
                    : null;

                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setInspectCage(c)}
                      className={`text-left p-4 rounded-2xl border transition-colors ${
                        visualState === 'maintenance'
                          ? 'bg-stone-100 border-stone-300'
                          : visualState === 'occupied'
                            ? 'bg-red-50 border-red-300'
                            : visualState === 'steril'
                              ? 'bg-amber-50 border-amber-300'
                              : 'bg-teal-50/70 border-teal-200 hover:border-teal-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-nums font-extrabold text-stone-900">{c.kodeKandang}</span>
                        <span className="text-[11px] font-bold text-stone-600">{c.namaPaket}</span>
                      </div>
                      <p className="text-xs text-stone-600 mt-1">{c.namaZona} · {c.jenisHewan}</p>
                      <p className="text-xs font-bold mt-2">
                        {visualState === 'maintenance'
                          ? 'Maintenance'
                          : visualState === 'occupied'
                            ? `Terisi: ${occupantBooking?.petNama || 'Tamu'}`
                            : visualState === 'steril'
                              ? 'Sterilisasi Disinfektan (2 Jam)'
                              : 'Tersedia Siap Huni'}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* BOOKINGS, WALK-IN, HANDOVER, CHECKOUT */}
        {activeTab === 'bookings' && (
          <section className="space-y-5">
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-extrabold text-stone-900 font-display">Manajemen Booking, Check-In & Check-Out</h1>
                  <p className="text-xs text-stone-500">Catat serah terima barang saat Check-In, pindah kandang darurat, dan hitung denda Check-Out otomatis.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowWalkinModal(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
                >
                  <Plus className="w-4 h-4" />
                  Input Booking Walk-In
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {['ALL', 'pending_payment', 'waiting_verification', 'confirmed', 'checked_in', 'checked_out', 'cancelled'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setBookingFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                      bookingFilter === st
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-[#FAF9F6] text-stone-700 border-stone-200'
                    }`}
                  >
                    {st === 'ALL' ? 'Semua' : BOOKING_STATUS_LABEL[st]}
                  </button>
                ))}
              </div>

              <div className="space-y-3">
                {filteredBookings.map((b) => {
                  const handoverDoc = handovers.find((h) => h.bookingId === b.id);
                  return (
                    <div key={b.id} className="border border-stone-200 rounded-xl p-4 bg-[#FAF9F6] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-nums font-bold text-stone-900">{b.kodeBooking}</span>
                          <span className="text-xs font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-800">
                            {BOOKING_STATUS_LABEL[b.statusBooking] || b.statusBooking}
                          </span>
                          <span className="text-xs font-semibold text-teal-800">{b.namaPaket} ({b.kodeKandang})</span>
                        </div>
                        <p className="text-sm font-semibold text-stone-900">
                          {b.petNama} ({b.petJenis}) — Pemilik: {b.userNama} {b.userWhatsapp ? `(${b.userWhatsapp})` : ''}
                        </p>
                        <p className="text-xs text-stone-600 font-mono-nums">
                          {b.tglCheckin} s/d {b.tglCheckout} ({b.totalMalam} malam) · Total: {formatRupiah(b.totalTagihan)} · Terbayar: {formatRupiah(b.nominalSudahBayar || 0)} · Sisa: {formatRupiah(b.sisaTagihan ?? 0)}
                        </p>
                        {handoverDoc && (
                          <p className="text-xs text-teal-800">
                            Handover Tercatat: {handoverDoc.daftarBarang.map((i) => `${i.namaBarang} (${i.jumlah})`).join(', ')}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2 shrink-0">
                        {b.statusBooking === 'confirmed' && (
                          <button
                            type="button"
                            onClick={() => {
                              setHandoverBooking(b);
                              setHoCondition('Sehat, aktif, siap menginap');
                            }}
                            className="px-3 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
                          >
                            Check-In & Handover
                          </button>
                        )}
                        {b.statusBooking === 'checked_in' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setCheckoutBooking(b);
                                const now = new Date();
                                setCoActualTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
                              }}
                              className="px-3 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700"
                            >
                              Check-Out & Hitung Denda
                            </button>
                            <button
                              type="button"
                              onClick={() => setMoveCageBooking(b)}
                              className="px-3 py-2 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-100 inline-flex items-center gap-1"
                            >
                              <ArrowLeftRight className="w-3.5 h-3.5" />
                              Pindah Kandang
                            </button>
                          </>
                        )}
                        {['pending_payment', 'waiting_verification', 'confirmed'].includes(b.statusBooking) && (
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await confirmAction({
                                title: `Batalkan Booking ${b.kodeBooking}?`,
                                description: 'Slot kandang akan langsung dibuka kembali untuk pelanggan lain.',
                                confirmLabel: 'Batalkan Booking',
                                danger: true,
                              });
                              if (!ok) return;
                              const slotId = slots.find((s) => s.bookingId === b.id)?.id || `slot_${b.id}`;
                              const batch = writeBatch(db);
                              batch.update(doc(db, 'bookings', b.id), { statusBooking: 'cancelled' });
                              batch.update(doc(db, 'cage_slots', slotId), { statusBooking: 'cancelled' });
                              await batch.commit();
                              await writeAudit('UPDATE', 'Booking', b.id, `Batalkan booking ${b.kodeBooking} via Admin.`);
                              showToast(`Booking ${b.kodeBooking} dibatalkan.`, 'info');
                            }}
                            className="px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50"
                          >
                            Batalkan
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* PAYMENTS VERIFICATION */}
        {activeTab === 'payments' && (
          <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
            <div>
              <h1 className="text-xl font-extrabold text-stone-900 font-display">Verifikasi Pembayaran & Riwayat Kasir</h1>
              <p className="text-xs text-stone-500">Periksa bukti transfer yang diunggah pelanggan sebelum mengonfirmasi reservasi.</p>
            </div>

            <div className="space-y-3">
              {payments.map((p) => (
                <div key={p.id} className="border border-stone-200 rounded-xl p-4 bg-[#FAF9F6] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-nums font-bold text-stone-900">{p.kodeBooking}</span>
                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-stone-200 text-stone-800">
                        {p.tahapBayar}
                      </span>
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded ${
                          p.statusVerifikasi === 'verified'
                            ? 'bg-teal-100 text-teal-800'
                            : p.statusVerifikasi === 'rejected'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {p.statusVerifikasi === 'verified' ? 'Terverifikasi' : p.statusVerifikasi === 'rejected' ? 'Ditolak' : 'Menunggu Verifikasi'}
                      </span>
                    </div>
                    <p className="text-sm font-bold font-mono-nums text-stone-900">{formatRupiah(p.nominal)}</p>
                    <p className="text-xs text-stone-600">
                      {p.userNama} · Metode: {p.metodeBayar} · {new Date(p.createdAt).toLocaleString('id-ID')}
                    </p>
                    {p.alasanPenolakan && <p className="text-xs text-red-700">Alasan tolak: {p.alasanPenolakan}</p>}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {p.buktiTransferUrl && (
                      <button
                        type="button"
                        onClick={() => setPreviewProofPayment(p)}
                        className="px-3 py-2 text-xs font-semibold text-stone-800 bg-white border border-stone-300 rounded-lg hover:bg-stone-100"
                      >
                        Lihat Bukti & Verifikasi
                      </button>
                    )}
                    {p.statusVerifikasi === 'pending' && !p.buktiTransferUrl && (
                      <button
                        type="button"
                        onClick={() => handleVerifyPayment(p, true)}
                        className="px-3 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
                      >
                        Setujui Langsung
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* DAILY REPORT CARDS */}
        {activeTab === 'reports' && (
          <section className="space-y-6">
            <form onSubmit={handleSaveDailyReport} className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <h1 className="text-xl font-extrabold text-stone-900 font-display">
                {repEditId ? 'Edit Daily Report Card' : 'Kirim Daily Report Card Baru'}
              </h1>

              {checkedInBookings.length === 0 ? (
                <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-4">
                  Belum ada anabul berstatus Sedang Menginap. Lakukan Check-In terlebih dahulu pada menu Booking & In/Out.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Pilih Anabul Menginap</label>
                    <select
                      value={repBookingId || checkedInBookings[0]?.id}
                      onChange={(e) => setRepBookingId(e.target.value)}
                      className="w-full px-3 py-2 border border-stone-300 rounded-xl bg-white"
                    >
                      {checkedInBookings.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.petNama} ({b.kodeKandang}) · {b.kodeBooking}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Sesi Laporan Hari Ini</label>
                    <select
                      value={repSesi}
                      onChange={(e) => setRepSesi(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-stone-300 rounded-xl bg-white"
                    >
                      {[1, 2, 3, 4].map((s) => (
                        <option key={s} value={s}>Sesi ke-{s}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Nafsu Makan</label>
                    <select
                      value={repMakan}
                      onChange={(e) => setRepMakan(e.target.value as DailyReport['statusMakan'])}
                      className="w-full px-3 py-2 border border-stone-300 rounded-xl bg-white"
                    >
                      <option value="Lahap">Lahap</option>
                      <option value="Sedang">Sedang</option>
                      <option value="Kurang Nafsu Makan">Kurang Nafsu Makan</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Kondisi Pup / Pipis</label>
                    <select
                      value={repPup}
                      onChange={(e) => setRepPup(e.target.value as DailyReport['statusPupPipis'])}
                      className="w-full px-3 py-2 border border-stone-300 rounded-xl bg-white"
                    >
                      <option value="Normal">Normal</option>
                      <option value="Lembek">Lembek</option>
                      <option value="Belum Pup/Pipis">Belum Pup/Pipis</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Catatan Aktivitas & Kesehatan</label>
                    <textarea
                      rows={2}
                      value={repNotes}
                      onChange={(e) => setRepNotes(e.target.value)}
                      placeholder="Ceritakan mood anabul, sesi bermain, dan respon interaksinya..."
                      className="w-full px-3 py-2 border border-stone-300 rounded-xl"
                    />
                  </div>

                  <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-stone-100 hover:bg-stone-200 rounded-xl cursor-pointer">
                      <Camera className="w-4 h-4 text-teal-700" />
                      {repUploading ? 'Mengunggah Media...' : 'Unggah Foto / Video Terbaru'}
                      <input
                        type="file"
                        accept="image/*,video/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          setRepUploading(true);
                          try {
                            const res = await uploadMediaFile(file, 'daily_reports');
                            setRepMediaUrl(res.url);
                            setRepMediaType(res.mediaType);
                            showToast('Media siap dilampirkan.', 'success');
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : 'Gagal unggah media.', 'error');
                          } finally {
                            setRepUploading(false);
                          }
                        }}
                      />
                    </label>
                    {repMediaUrl && <span className="text-xs font-semibold text-teal-700">Media terlampir ({repMediaType})</span>}
                  </div>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={checkedInBookings.length === 0 || repUploading}
                  className="px-5 py-2.5 text-xs font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 disabled:opacity-50"
                >
                  {repEditId ? 'Simpan Perubahan Laporan' : 'Kirim Daily Report Sekarang'}
                </button>
                {repEditId && (
                  <button
                    type="button"
                    onClick={() => { setRepEditId(''); setRepNotes(''); setRepMediaUrl(''); }}
                    className="px-4 py-2.5 text-xs font-semibold bg-stone-200 rounded-xl"
                  >
                    Batal Edit
                  </button>
                )}
              </div>
            </form>

            {/* Reports History List + Quick WhatsApp Send */}
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <h2 className="text-lg font-bold text-stone-900">Riwayat Daily Report & Kirim WhatsApp</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {reports.map((r) => {
                  const bkg = bookings.find((b) => b.id === r.bookingId);
                  const waText = buildDailyReportWhatsAppMessage({
                    userNama: bkg?.userNama || 'Kak',
                    petNama: r.petNama,
                    kodeBooking: r.kodeBooking,
                    kodeKandang: r.kodeKandang,
                    sesiKe: r.sesiKe,
                    statusMakan: r.statusMakan,
                    statusPupPipis: r.statusPupPipis,
                    catatanAktivitas: r.catatanAktivitas || '',
                    appUrl: window.location.origin,
                  });
                  const waHref = buildWhatsAppLink(bkg?.userWhatsapp || cms.whatsappAdmin, waText);

                  return (
                    <div key={r.id} className="border border-stone-200 rounded-xl p-4 bg-[#FAF9F6] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-sm text-stone-900">
                          {r.petNama} · Sesi #{r.sesiKe} ({r.tanggalLaporan})
                        </p>
                        <div className="flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setRepEditId(r.id);
                              setRepBookingId(r.bookingId);
                              setRepSesi(r.sesiKe);
                              setRepMakan(r.statusMakan);
                              setRepPup(r.statusPupPipis);
                              setRepNotes(r.catatanAktivitas || '');
                              setRepMediaUrl(r.mediaUrl || '');
                              setRepMediaType(r.tipeMedia || 'image');
                            }}
                            className="text-teal-700 font-semibold hover:underline"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDailyReport(r)}
                            className="text-red-600 font-semibold hover:underline"
                          >
                            Hapus
                          </button>
                        </div>
                      </div>
                      <p className="text-xs text-stone-700">
                        Makan: <strong>{r.statusMakan}</strong> · Pup/Pipis: <strong>{r.statusPupPipis}</strong>
                      </p>
                      {r.catatanAktivitas && <p className="text-xs text-stone-600">{r.catatanAktivitas}</p>}
                      {r.mediaUrl && (
                        r.tipeMedia === 'video' ? (
                          <video src={r.mediaUrl} controls className="w-full h-36 rounded-lg object-cover bg-stone-900" />
                        ) : (
                          <img src={r.mediaUrl} alt={r.petNama} className="w-full h-36 rounded-lg object-cover" />
                        )
                      )}
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        Kirim Info ke WhatsApp User
                      </a>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* MASTER, CMS, AUDIT DELEGATION */}
        {(activeTab === 'master' || activeTab === 'cms' || activeTab === 'audit') && (
          <AdminMasterCmsPanel
            section={activeTab}
            admin={admin}
            packages={packages}
            cages={cages}
            adminsList={adminsList}
            operational={operational}
            cms={cms}
            auditLogs={auditLogs}
            onWriteAudit={writeAudit}
          />
        )}
      </main>

      {/* INSPECT CAGE MODAL */}
      {inspectCage && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-stone-900">Detail Kandang {inspectCage.kodeKandang}</h3>
              <button type="button" onClick={() => setInspectCage(null)} className="p-1 text-stone-400 hover:text-stone-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-stone-600">{inspectCage.namaZona} · {inspectCage.namaPaket} · {inspectCage.jenisHewan}</p>
            <p className="text-xs text-stone-500">Catatan: {inspectCage.catatan || '-'}</p>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  const nextStatus = inspectCage.statusFisik === 'ready' ? 'maintenance' : 'ready';
                  await updateDoc(doc(db, 'cages', inspectCage.id), { statusFisik: nextStatus });
                  await writeAudit('UPDATE', 'Kandang', inspectCage.id, `Ubah status fisik ${inspectCage.kodeKandang} menjadi ${nextStatus}.`);
                  showToast(`Status ${inspectCage.kodeKandang} diubah ke ${nextStatus}.`, 'success');
                  setInspectCage(null);
                }}
                className="flex-1 py-2.5 text-xs font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
              >
                {inspectCage.statusFisik === 'ready' ? 'Set Mode Maintenance' : 'Set Status Ready'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WALK-IN BOOKING MODAL */}
      {showWalkinModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4">
          <form onSubmit={handleCreateWalkinBooking} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-stone-900">Input Booking Walk-In</h3>
              <button type="button" onClick={() => setShowWalkinModal(false)} className="p-1 text-stone-400 hover:text-stone-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <input type="text" required placeholder="Nama Pemilik" value={wiUserNama} onChange={(e) => setWiUserNama(e.target.value)} className="px-3 py-2 border border-stone-300 rounded-xl" />
              <input type="tel" required placeholder="No WhatsApp (08...)" value={wiWhatsapp} onChange={(e) => setWiWhatsapp(e.target.value)} className="px-3 py-2 border border-stone-300 rounded-xl font-mono-nums" />
              <input type="text" required placeholder="Nama Anabul" value={wiPetNama} onChange={(e) => setWiPetNama(e.target.value)} className="px-3 py-2 border border-stone-300 rounded-xl" />
              <select value={wiPetJenis} onChange={(e) => setWiPetJenis(e.target.value as PetType)} className="px-3 py-2 border border-stone-300 rounded-xl bg-white">
                <option value="Kucing">Kucing</option>
                <option value="Anjing">Anjing</option>
                <option value="Lainnya">Lainnya</option>
              </select>
              <select value={selectedWiPackage?.id || ''} onChange={(e) => setWiPackageId(e.target.value)} className="px-3 py-2 border border-stone-300 rounded-xl bg-white">
                {activePackages.map((p) => (
                  <option key={p.id} value={p.id}>{p.namaPaket} ({formatRupiah(p.hargaPerMalam)})</option>
                ))}
              </select>
              <select value={wiPayMode} onChange={(e) => setWiPayMode(e.target.value as 'DP 50%' | 'Lunas 100%')} className="px-3 py-2 border border-stone-300 rounded-xl bg-white">
                <option value="Lunas 100%">Lunas 100%</option>
                <option value="DP 50%">DP 50%</option>
              </select>
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">Check-In</label>
                <input type="date" value={wiCheckin} onChange={(e) => setWiCheckin(e.target.value)} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">Check-Out</label>
                <input type="date" value={wiCheckout} onChange={(e) => setWiCheckout(e.target.value)} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">Kandang Tersedia</label>
                <select value={wiCageId} onChange={(e) => setWiCageId(e.target.value)} className="w-full px-3 py-2 border border-stone-300 rounded-xl bg-white">
                  {wiAvailableCages.length === 0 ? (
                    <option value="">Tidak ada kandang kosong</option>
                  ) : (
                    wiAvailableCages.map((c) => (
                      <option key={c.id} value={c.id}>{c.kodeKandang} — {c.namaZona}</option>
                    ))
                  )}
                </select>
              </div>
            </div>
            {wiCost?.valid && (
              <div className="bg-[#FAF9F6] border border-stone-200 rounded-xl p-3 text-xs space-y-1">
                <p>Durasi: <strong>{wiCost.totalMalam} malam</strong></p>
                <p>Total Tagihan: <strong className="font-mono-nums">{formatRupiah(wiCost.biayaPaket)}</strong></p>
                <p>Dibayar Sekarang: <strong className="font-mono-nums text-teal-800">{formatRupiah(wiCost.nominalWajibBayar)}</strong></p>
              </div>
            )}
            <button type="submit" disabled={wiSaving || wiAvailableCages.length === 0} className="w-full py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 disabled:opacity-50">
              {wiSaving ? 'Menyimpan...' : 'Simpan & Konfirmasi Booking Walk-In'}
            </button>
          </form>
        </div>
      )}

      {/* CHECK-IN & HANDOVER MODAL */}
      {handoverBooking && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4">
          <form onSubmit={handleConfirmCheckinHandover} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-stone-900">Check-In & Handover ({handoverBooking.kodeBooking})</h3>
              <button type="button" onClick={() => setHandoverBooking(null)} className="p-1 text-stone-400 hover:text-stone-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-stone-600">
              Anabul: <strong>{handoverBooking.petNama}</strong> · Kandang {handoverBooking.kodeKandang}
            </p>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Kondisi Fisik Saat Masuk</label>
              <input type="text" required value={hoCondition} onChange={(e) => setHoCondition(e.target.value)} className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl" />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-stone-700">Daftar Barang Bawaan</label>
                <button
                  type="button"
                  onClick={() => setHoItems((prev) => [...prev, { namaBarang: '', jumlah: 1, keterangan: '' }])}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  + Tambah Item
                </button>
              </div>
              {hoItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <input
                    type="text"
                    placeholder="Nama barang"
                    value={it.namaBarang}
                    onChange={(e) => setHoItems((prev) => prev.map((row, i) => (i === idx ? { ...row, namaBarang: e.target.value } : row)))}
                    className="col-span-5 px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg"
                  />
                  <input
                    type="number"
                    min={1}
                    value={it.jumlah}
                    onChange={(e) => setHoItems((prev) => prev.map((row, i) => (i === idx ? { ...row, jumlah: Number(e.target.value) } : row)))}
                    className="col-span-2 px-2 py-1.5 text-xs border border-stone-300 rounded-lg font-mono-nums"
                  />
                  <input
                    type="text"
                    placeholder="Keterangan"
                    value={it.keterangan}
                    onChange={(e) => setHoItems((prev) => prev.map((row, i) => (i === idx ? { ...row, keterangan: e.target.value } : row)))}
                    className="col-span-4 px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setHoItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-red-600 flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div>
              <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold bg-stone-100 rounded-xl cursor-pointer">
                <Camera className="w-4 h-4 text-teal-700" />
                {hoUploading ? 'Mengunggah Foto Barang...' : 'Foto Barang Bawaan (Opsional)'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setHoUploading(true);
                    try {
                      const res = await uploadMediaFile(file, 'handovers');
                      setHoPhotoUrl(res.url);
                    } finally {
                      setHoUploading(false);
                    }
                  }}
                />
              </label>
              {hoPhotoUrl && <img src={hoPhotoUrl} alt="Foto handover" className="mt-2 h-24 rounded-lg object-cover" />}
            </div>
            <button type="submit" disabled={hoUploading} className="w-full py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800">
              Simpan Handover & Resmi Check-In
            </button>
          </form>
        </div>
      )}

      {/* MOVE CAGE MODAL */}
      {moveCageBooking && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-stone-900">Pindah Kandang Darurat</h3>
              <button type="button" onClick={() => setMoveCageBooking(null)} className="p-1 text-stone-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-stone-600">
              Pindahkan <strong>{moveCageBooking.petNama}</strong> dari kandang {moveCageBooking.kodeKandang} ke kandang lain yang ready:
            </p>
            <select value={targetMoveCageId} onChange={(e) => setTargetMoveCageId(e.target.value)} className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl">
              <option value="">Pilih kandang tujuan...</option>
              {cages
                .filter((c) => c.isActive && c.statusFisik === 'ready' && c.id !== moveCageBooking.cageId)
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.kodeKandang} — {c.namaPaket} ({c.jenisHewan})</option>
                ))}
            </select>
            <button type="button" disabled={!targetMoveCageId} onClick={handleEmergencyMoveCage} className="w-full py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl disabled:opacity-50">
              Konfirmasi Pindah Kandang
            </button>
          </div>
        </div>
      )}

      {/* CHECK-OUT & LATE FEE MODAL */}
      {checkoutBooking && checkoutFeePreview && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-stone-900">Check-Out & Kalkulator Denda</h3>
              <button type="button" onClick={() => setCheckoutBooking(null)} className="p-1 text-stone-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs text-stone-600 space-y-1">
              <p>Booking: <strong>{checkoutBooking.kodeBooking}</strong> ({checkoutBooking.petNama})</p>
              <p>Jadwal Check-Out: <span className="font-mono-nums">{checkoutBooking.tglCheckout} pukul {operational.jamCheckoutDefault} WIB</span></p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Jam Penjemputan Aktual Hari Ini</label>
              <input type="time" value={coActualTime} onChange={(e) => setCoActualTime(e.target.value)} className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl font-mono-nums" />
            </div>
            <div className="bg-[#FAF9F6] border border-stone-200 rounded-xl p-4 space-y-1.5 text-xs">
              <p className="font-semibold text-stone-800">{checkoutFeePreview.fee.keterangan}</p>
              <div className="flex justify-between">
                <span>Sisa Tagihan Menginap</span>
                <span className="font-mono-nums font-bold">{formatRupiah(checkoutFeePreview.baseRemaining)}</span>
              </div>
              <div className="flex justify-between">
                <span>Denda Keterlambatan</span>
                <span className="font-mono-nums font-bold text-amber-700">{formatRupiah(checkoutFeePreview.fee.denda)}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-stone-200 text-sm font-extrabold text-teal-800">
                <span>Total Pelunasan Saat Ini</span>
                <span className="font-mono-nums">{formatRupiah(checkoutFeePreview.grandRemaining)}</span>
              </div>
            </div>
            {checkoutFeePreview.grandRemaining > 0 && (
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Metode Pelunasan Kasir</label>
                <input type="text" value={coPaymentMethod} onChange={(e) => setCoPaymentMethod(e.target.value)} className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl" />
              </div>
            )}
            <button type="button" onClick={handleFinalizeCheckout} className="w-full py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800">
              Selesaikan Check-Out & Mulai Sterilisasi 2 Jam
            </button>
          </div>
        </div>
      )}

      {/* PRINTABLE RECEIPT MODAL */}
      {coReceiptBooking && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-stone-900">Struk Check-Out PawGuard</h3>
                <p className="text-xs text-stone-500">{coReceiptBooking.booking.kodeBooking}</p>
              </div>
              <button type="button" onClick={() => setCoReceiptBooking(null)} className="p-1 text-stone-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs space-y-1.5 text-stone-700">
              <p>Pelanggan: <strong>{coReceiptBooking.booking.userNama}</strong></p>
              <p>Anabul: <strong>{coReceiptBooking.booking.petNama}</strong> ({coReceiptBooking.booking.kodeKandang})</p>
              <p>Paket: {coReceiptBooking.booking.namaPaket} ({coReceiptBooking.booking.totalMalam} malam)</p>
              <p>Waktu Check-Out: {new Date(coReceiptBooking.actualCheckoutIso).toLocaleString('id-ID')}</p>
              <p>{coReceiptBooking.lateNote}</p>
              <div className="pt-2 border-t border-stone-200 flex justify-between font-bold text-sm text-stone-900">
                <span>Total Lunas</span>
                <span className="font-mono-nums">{formatRupiah(coReceiptBooking.booking.totalTagihan)}</span>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-white bg-teal-700 rounded-xl"
              >
                <Printer className="w-4 h-4" />
                Cetak Struk
              </button>
              <button
                type="button"
                onClick={() => setCoReceiptBooking(null)}
                className="px-4 py-2.5 text-xs font-semibold bg-stone-200 rounded-xl"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAYMENT PROOF PREVIEW & VERIFY MODAL */}
      {previewProofPayment && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-stone-900">Verifikasi Bukti ({previewProofPayment.kodeBooking})</h3>
              <button type="button" onClick={() => setPreviewProofPayment(null)} className="p-1 text-stone-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs text-stone-700 space-y-1">
              <p>Pengirim: <strong>{previewProofPayment.userNama}</strong></p>
              <p>Nominal: <strong className="font-mono-nums">{formatRupiah(previewProofPayment.nominal)}</strong> ({previewProofPayment.tahapBayar})</p>
              <p>Rekening: {previewProofPayment.metodeBayar}</p>
            </div>
            {previewProofPayment.buktiTransferUrl && (
              <img src={previewProofPayment.buktiTransferUrl} alt="Bukti transfer" className="w-full max-h-80 object-contain rounded-xl border border-stone-200 bg-stone-50" />
            )}
            {previewProofPayment.statusVerifikasi === 'pending' && (
              <div className="space-y-3 pt-2 border-t border-stone-200">
                <input
                  type="text"
                  placeholder="Isi alasan jika ingin menolak bukti..."
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-xl"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleVerifyPayment(previewProofPayment, true)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Setujui & Verifikasi
                  </button>
                  <button
                    type="button"
                    onClick={() => handleVerifyPayment(previewProofPayment, false)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-white bg-red-600 rounded-xl hover:bg-red-700"
                  >
                    <XCircle className="w-4 h-4" />
                    Tolak Bukti
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
