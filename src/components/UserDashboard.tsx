import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CalendarPlus,
  Camera,
  CreditCard,
  Edit3,
  HeartPulse,
  LogOut,
  MessageCircle,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, uploadMediaFile } from '../firebase-config';
import type {
  BookingRecord,
  CageSlot,
  CageUnit,
  CmsSettings,
  DailyReport,
  HealthCondition,
  OperationalSettings,
  PackagePlan,
  PaymentRecord,
  PetCharacter,
  PetProfile,
  PetType,
  UserProfile,
  VaccineStatus,
} from '../types/pawguard';
import {
  buildCheckoutTimestamp,
  buildWhatsAppLink,
  calculateRefundPolicy,
  computeTotalNights,
  formatRupiah,
  isCageConflicting,
} from '../utils/pawguardLogic';
import { useToast } from './ToastProvider';
import { BookingWizardModal } from './BookingWizardModal';
import { UserCheckoutModal } from './UserCheckoutModal';

interface Props {
  userProfile: UserProfile;
  packages: PackagePlan[];
  cages: CageUnit[];
  slots: CageSlot[];
  operational: OperationalSettings;
  cms: CmsSettings;
  initialBookingPreset?: {
    packageId?: string;
    petType?: 'Kucing' | 'Anjing';
    checkinDate?: string;
    checkoutDate?: string;
  } | null;
  onClearInitialPreset: () => void;
  onLogout: () => void;
}

const BOOKING_STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Menunggu Pembayaran',
  waiting_verification: 'Menunggu Verifikasi Admin',
  confirmed: 'Terkonfirmasi',
  checked_in: 'Sedang Menginap',
  checked_out: 'Selesai Check-Out',
  cancelled: 'Dibatalkan',
  expired: 'Kadaluarsa',
};

export function UserDashboard({
  userProfile,
  packages,
  cages,
  slots,
  operational,
  cms,
  initialBookingPreset,
  onClearInitialPreset,
  onLogout,
}: Props) {
  const { showToast, confirmAction } = useToast();
  const [activeTab, setActiveTab] = useState<'ringkasan' | 'anabul' | 'laporan' | 'profil'>('ringkasan');

  const [pets, setPets] = useState<PetProfile[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [reports, setReports] = useState<DailyReport[]>([]);

  // Profile form state
  const [noWhatsapp, setNoWhatsapp] = useState(userProfile.noWhatsapp || '');
  const [alamat, setAlamat] = useState(userProfile.alamat || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Pet CRUD modal
  const [petFormOpen, setPetFormOpen] = useState(false);
  const [editingPet, setEditingPet] = useState<PetProfile | null>(null);
  const [petName, setPetName] = useState('');
  const [petType, setPetType] = useState<PetType>('Kucing');
  const [petBreed, setPetBreed] = useState('');
  const [petAgeMonths, setPetAgeMonths] = useState(12);
  const [petWeightKg, setPetWeightKg] = useState(4);
  const [petGender, setPetGender] = useState<'Jantan' | 'Betina'>('Jantan');
  const [petSteril, setPetSteril] = useState(false);
  const [petVaccine, setPetVaccine] = useState<VaccineStatus>('Lengkap');
  const [petHealth, setPetHealth] = useState<HealthCondition>('Sehat');
  const [petAllergy, setPetAllergy] = useState('');
  const [petCharacter, setPetCharacter] = useState<PetCharacter>('Ramah');
  const [petVaxFile, setPetVaxFile] = useState<File | null>(null);
  const [savingPet, setSavingPet] = useState(false);

  // Booking wizard & checkout modals
  const [wizardOpen, setWizardOpen] = useState(Boolean(initialBookingPreset));
  const [checkoutBooking, setCheckoutBooking] = useState<BookingRecord | null>(null);

  // Extend Stay modal
  const [extendBooking, setExtendBooking] = useState<BookingRecord | null>(null);
  const [newCheckoutDate, setNewCheckoutDate] = useState('');
  const [alternateCageId, setAlternateCageId] = useState('');
  const [extending, setExtending] = useState(false);

  // Review modal
  const [reviewBooking, setReviewBooking] = useState<BookingRecord | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState('');

  useEffect(() => {
    if (initialBookingPreset) {
      setWizardOpen(true);
    }
  }, [initialBookingPreset]);

  // Real-time listeners scoped strictly to userProfile.uid
  useEffect(() => {
    const qPets = query(collection(db, 'pets'), where('userId', '==', userProfile.uid), limit(50));
    const unsubPets = onSnapshot(
      qPets,
      (snap) => setPets(snap.docs.map((d) => d.data() as PetProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'pets'),
    );

    const qBookings = query(
      collection(db, 'bookings'),
      where('userId', '==', userProfile.uid),
      limit(50),
    );
    const unsubBookings = onSnapshot(
      qBookings,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as BookingRecord);
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setBookings(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'bookings'),
    );

    const qPayments = query(
      collection(db, 'payments'),
      where('userId', '==', userProfile.uid),
      limit(50),
    );
    const unsubPayments = onSnapshot(
      qPayments,
      (snap) => setPayments(snap.docs.map((d) => d.data() as PaymentRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments'),
    );

    const qReports = query(
      collection(db, 'daily_reports'),
      where('userId', '==', userProfile.uid),
      limit(80),
    );
    const unsubReports = onSnapshot(
      qReports,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as DailyReport);
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setReports(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'daily_reports'),
    );

    return () => {
      unsubPets();
      unsubBookings();
      unsubPayments();
      unsubReports();
    };
  }, [userProfile.uid]);

  const needsProfileCompletion = !userProfile.noWhatsapp || !userProfile.alamat;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noWhatsapp.trim() || !alamat.trim()) {
      showToast('Nomor WhatsApp dan Alamat wajib diisi.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await updateDoc(doc(db, 'users', userProfile.uid), {
        noWhatsapp: noWhatsapp.trim(),
        alamat: alamat.trim(),
      });
      showToast('Profil kontak berhasil disimpan.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userProfile.uid}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const openPetForm = (pet?: PetProfile) => {
    if (pet) {
      setEditingPet(pet);
      setPetName(pet.namaHewan);
      setPetType(pet.jenisHewan);
      setPetBreed(pet.ras || '');
      setPetAgeMonths(pet.umurBulan || 12);
      setPetWeightKg(pet.beratKg || 4);
      setPetGender(pet.jenisKelamin || 'Jantan');
      setPetSteril(Boolean(pet.statusSteril));
      setPetVaccine(pet.statusVaksin);
      setPetHealth(pet.kondisiKesehatan);
      setPetAllergy(pet.catatanAlergi || '');
      setPetCharacter(pet.karakter);
    } else {
      setEditingPet(null);
      setPetName('');
      setPetType('Kucing');
      setPetBreed('');
      setPetAgeMonths(12);
      setPetWeightKg(4);
      setPetGender('Jantan');
      setPetSteril(false);
      setPetVaccine('Lengkap');
      setPetHealth('Sehat');
      setPetAllergy('');
      setPetCharacter('Ramah');
    }
    setPetVaxFile(null);
    setPetFormOpen(true);
  };

  const handleSavePet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!petName.trim()) {
      showToast('Nama anabul wajib diisi.', 'error');
      return;
    }
    setSavingPet(true);
    try {
      let fotoVaksinUrl = editingPet?.fotoVaksinUrl || '';
      if (petVaxFile) {
        const uploaded = await uploadMediaFile(petVaxFile, `vaccines/${userProfile.uid}`);
        fotoVaksinUrl = uploaded.url;
      }
      const id = editingPet?.id || `pet_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const payload: PetProfile = {
        id,
        userId: userProfile.uid,
        userNama: userProfile.namaLengkap,
        namaHewan: petName.trim(),
        jenisHewan: petType,
        ras: petBreed.trim(),
        umurBulan: Number(petAgeMonths),
        beratKg: Number(petWeightKg),
        jenisKelamin: petGender,
        statusSteril: petSteril,
        statusVaksin: petVaccine,
        fotoVaksinUrl,
        kondisiKesehatan: petHealth,
        catatanAlergi: petAllergy.trim(),
        karakter: petCharacter,
        createdAt: editingPet?.createdAt || new Date().toISOString(),
      };
      await setDoc(doc(db, 'pets', id), payload);
      showToast(editingPet ? 'Data anabul diperbarui.' : 'Anabul berhasil ditambahkan!', 'success');
      setPetFormOpen(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'pets');
    } finally {
      setSavingPet(false);
    }
  };

  const handleDeletePet = async (pet: PetProfile) => {
    const ok = await confirmAction({
      title: `Hapus Profil ${pet.namaHewan}?`,
      description: 'Data profil hewan ini akan dihapus dari Garasi Anabul Anda.',
      confirmLabel: 'Hapus',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'pets', pet.id));
      showToast(`Profil ${pet.namaHewan} dihapus.`, 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `pets/${pet.id}`);
    }
  };

  const handleCancelBooking = async (booking: BookingRecord) => {
    const refund = calculateRefundPolicy({
      checkinMs: Date.parse(booking.tglCheckin),
      cancelMs: Date.now(),
      nominalSudahBayar: booking.nominalSudahBayar ?? 0,
    });
    const ok = await confirmAction({
      title: `Batalkan Pesanan ${booking.kodeBooking}?`,
      description: `${refund.policyLabel} Estimasi dana kembali: ${formatRupiah(refund.refundAmount)}.`,
      confirmLabel: 'Ya, Batalkan Pesanan',
      danger: true,
    });
    if (!ok) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', booking.id), { statusBooking: 'cancelled' });
      batch.update(doc(db, 'cage_slots', `slot_${booking.id}`), { statusBooking: 'cancelled' });
      await batch.commit();
      showToast(`Pesanan ${booking.kodeBooking} dibatalkan.`, 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bookings/${booking.id}`);
    }
  };

  // Extension logic: check same cage or offer alternate cage
  const extendAnalysis = useMemo(() => {
    if (!extendBooking || !newCheckoutDate) return null;
    const oldOutDateStr = extendBooking.tglCheckout.slice(0, 10);
    const extraNights = computeTotalNights(oldOutDateStr, newCheckoutDate);
    if (extraNights < 1) {
      return { valid: false as const, error: 'Pilih tanggal check-out baru setelah tanggal check-out saat ini.' };
    }
    const reqInMs = Date.parse(extendBooking.tglCheckin);
    const newOutMs = buildCheckoutTimestamp(newCheckoutDate, operational.jamCheckoutDefault).getTime();

    const sameCageConflict = isCageConflicting({
      cageId: extendBooking.cageId,
      requestedCheckinMs: reqInMs,
      requestedCheckoutMs: newOutMs,
      jedaSterilisasiJam: operational.jedaSterilisasiJam,
      slots,
      ignoreBookingId: extendBooking.id,
    });

    const extraCost = extraNights * extendBooking.hargaDealPerMalam;
    const petCat = extendBooking.petJenis === 'Anjing' ? 'Anjing' : 'Kucing';
    const altCages = sameCageConflict.hasConflict
      ? cages.filter(
          (c) =>
            c.isActive &&
            c.statusFisik === 'ready' &&
            c.packageId === extendBooking.packageId &&
            c.jenisHewan === petCat &&
            !isCageConflicting({
              cageId: c.id,
              requestedCheckinMs: reqInMs,
              requestedCheckoutMs: newOutMs,
              jedaSterilisasiJam: operational.jedaSterilisasiJam,
              slots,
              ignoreBookingId: extendBooking.id,
            }).hasConflict,
        )
      : [];

    return {
      valid: true as const,
      extraNights,
      extraCost,
      sameCageFree: !sameCageConflict.hasConflict,
      newOutMs,
      altCages,
    };
  }, [extendBooking, newCheckoutDate, operational, slots, cages]);

  const handleConfirmExtend = async () => {
    if (!extendBooking || !extendAnalysis?.valid) return;
    const targetCage = extendAnalysis.sameCageFree
      ? { id: extendBooking.cageId, kodeKandang: extendBooking.kodeKandang || '' }
      : cages.find((c) => c.id === alternateCageId);

    if (!targetCage) {
      showToast('Pilih kandang alternatif yang tersedia terlebih dahulu.', 'error');
      return;
    }

    setExtending(true);
    try {
      const newSterilMs = extendAnalysis.newOutMs + operational.jedaSterilisasiJam * 3600 * 1000;
      const newTotalMalam = extendBooking.totalMalam + extendAnalysis.extraNights;
      const newBiayaTambahan = (extendBooking.biayaTambahan ?? 0) + extendAnalysis.extraCost;
      const newTotalTagihan = extendBooking.totalTagihan + extendAnalysis.extraCost;
      const newSisa = (extendBooking.sisaTagihan ?? 0) + extendAnalysis.extraCost;

      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', extendBooking.id), {
        tglCheckout: new Date(extendAnalysis.newOutMs).toISOString(),
        waktuSelesaiSterilisasi: new Date(newSterilMs).toISOString(),
        totalMalam: newTotalMalam,
        biayaTambahan: newBiayaTambahan,
        totalTagihan: newTotalTagihan,
        sisaTagihan: newSisa,
        cageId: targetCage.id,
        kodeKandang: targetCage.kodeKandang,
      });
      batch.update(doc(db, 'cage_slots', `slot_${extendBooking.id}`), {
        cageId: targetCage.id,
        tglCheckoutMs: extendAnalysis.newOutMs,
        waktuSelesaiSterilisasiMs: newSterilMs,
      });
      await batch.commit();
      showToast(
        `Perpanjangan ${extendAnalysis.extraNights} malam berhasil! Tagihan tambahan ${formatRupiah(extendAnalysis.extraCost)}.`,
        'success',
      );
      setExtendBooking(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bookings/${extendBooking.id}`);
    } finally {
      setExtending(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewBooking) return;
    try {
      await updateDoc(doc(db, 'bookings', reviewBooking.id), {
        reviewRating,
        reviewText: reviewText.trim(),
      });
      showToast('Terima kasih atas ulasan Anda!', 'success');
      setReviewBooking(null);
      setReviewText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bookings/${reviewBooking.id}`);
    }
  };

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Top Welcome Bar */}
      <div className="bg-white border border-stone-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {userProfile.fotoProfil ? (
            <img
              src={userProfile.fotoProfil}
              alt={userProfile.namaLengkap}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-full object-cover border border-stone-200"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-teal-700 text-white flex items-center justify-center font-bold text-lg">
              {userProfile.namaLengkap.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
            <h1 className="text-xl font-bold text-stone-900">Halo, {userProfile.namaLengkap}</h1>
            <p className="text-xs text-stone-500">
              {userProfile.email} · {userProfile.noWhatsapp || 'Nomor WhatsApp belum diisi'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setWizardOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 transition-colors"
          >
            <Plus className="w-4 h-4" />
            Booking Baru
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-stone-700 bg-stone-100 rounded-xl hover:bg-stone-200 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Keluar
          </button>
        </div>
      </div>

      {/* Mandatory First-Login Contact Form Banner */}
      {needsProfileCompletion && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-4"
        >
          <div>
            <h2 className="text-base font-bold text-amber-950">
              Lengkapi Nomor WhatsApp & Alamat Anda
            </h2>
            <p className="text-xs text-amber-800 mt-0.5">
              Diperlukan untuk pengiriman notifikasi laporan harian anabul dan konfirmasi check-in.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={noWhatsapp}
              onChange={(e) => setNoWhatsapp(e.target.value)}
              placeholder="Nomor WhatsApp (mis. 081234567890)"
              className="px-3.5 py-2 text-sm bg-white border border-amber-300 rounded-xl"
            />
            <input
              type="text"
              required
              value={alamat}
              onChange={(e) => setAlamat(e.target.value)}
              placeholder="Alamat Lengkap Tempat Tinggal"
              className="px-3.5 py-2 text-sm bg-white border border-amber-300 rounded-xl"
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800"
          >
            {savingProfile ? 'Menyimpan...' : 'Simpan Data Kontak'}
          </button>
        </form>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-stone-200/70 rounded-xl w-fit">
        {(
          [
            ['ringkasan', 'Pesanan & Transaksi'],
            ['anabul', `Garasi Anabul (${pets.length})`],
            ['laporan', `Daily Report (${reports.length})`],
            ['profil', 'Profil Kontak'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeTab === id ? 'bg-white text-teal-800 shadow-sm' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: BOOKINGS & TRANSACTIONS */}
      {activeTab === 'ringkasan' && (
        <div className="space-y-4">
          {bookings.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center space-y-3">
              <p className="text-base font-bold text-stone-900">Belum Ada Riwayat Booking</p>
              <p className="text-sm text-stone-600">
                Tambahkan profil anabul Anda di tab Garasi Anabul, lalu pilih kamar melalui Wizard Booking.
              </p>
              <button
                type="button"
                onClick={() => setWizardOpen(true)}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
              >
                Buat Booking Pertama
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {bookings.map((b) => {
                const rejectedPayment = payments.find(
                  (p) => p.bookingId === b.id && p.statusVerifikasi === 'rejected',
                );
                return (
                  <div
                    key={b.id}
                    className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-100 pb-3">
                      <div>
                        <p className="text-xs font-mono-nums font-bold text-teal-800">
                          {b.kodeBooking} · Kandang {b.kodeKandang}
                        </p>
                        <h3 className="text-lg font-bold text-stone-900">
                          {b.petNama} — Paket {b.namaPaket}
                        </h3>
                      </div>
                      <span className="text-xs font-semibold text-stone-800">
                        Status: {BOOKING_STATUS_LABEL[b.statusBooking] || b.statusBooking}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <span className="text-stone-500 block">Check-In</span>
                        <span className="font-mono-nums font-semibold text-stone-900">
                          {b.tglCheckin.slice(0, 10)} ({operational.jamCheckinDefault})
                        </span>
                      </div>
                      <div>
                        <span className="text-stone-500 block">Check-Out</span>
                        <span className="font-mono-nums font-semibold text-stone-900">
                          {b.tglCheckout.slice(0, 10)} ({operational.jamCheckoutDefault})
                        </span>
                      </div>
                      <div>
                        <span className="text-stone-500 block">Total Tagihan</span>
                        <span className="font-mono-nums font-bold text-stone-900">
                          {formatRupiah(b.totalTagihan)}
                        </span>
                      </div>
                      <div>
                        <span className="text-stone-500 block">Sisa Tagihan</span>
                        <span className="font-mono-nums font-bold text-amber-700">
                          {formatRupiah(b.sisaTagihan ?? 0)}
                        </span>
                      </div>
                    </div>

                    {rejectedPayment && (
                      <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800">
                        Bukti transfer sebelumnya ditolak Admin: <strong>{rejectedPayment.alasanPenolakan || 'Foto kurang jelas'}</strong>. Silakan unggah ulang bukti pembayaran.
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {(b.statusBooking === 'pending_payment' ||
                        ((b.sisaTagihan ?? 0) > 0 && ['confirmed', 'checked_in'].includes(b.statusBooking)) ||
                        rejectedPayment) && (
                        <button
                          type="button"
                          onClick={() => setCheckoutBooking(b)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          {b.statusBooking === 'pending_payment' ? 'Bayar & Upload Bukti' : 'Bayar Sisa / Unggah Ulang'}
                        </button>
                      )}

                      {['confirmed', 'checked_in'].includes(b.statusBooking) && (
                        <button
                          type="button"
                          onClick={() => {
                            setExtendBooking(b);
                            setNewCheckoutDate('');
                            setAlternateCageId('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-stone-800 bg-stone-100 rounded-lg hover:bg-stone-200"
                        >
                          <CalendarPlus className="w-3.5 h-3.5" />
                          Ajukan Perpanjang Hari
                        </button>
                      )}

                      {['pending_payment', 'waiting_verification', 'confirmed'].includes(b.statusBooking) && (
                        <button
                          type="button"
                          onClick={() => handleCancelBooking(b)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 rounded-lg hover:bg-red-100"
                        >
                          Batalkan Pesanan
                        </button>
                      )}

                      {b.statusBooking === 'checked_out' && !b.reviewRating && (
                        <button
                          type="button"
                          onClick={() => setReviewBooking(b)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-50 rounded-lg hover:bg-amber-100"
                        >
                          <Star className="w-3.5 h-3.5" />
                          Beri Ulasan
                        </button>
                      )}

                      {b.reviewRating && (
                        <span className="text-xs text-stone-600">
                          Ulasan Anda: {b.reviewRating}/5 — &ldquo;{b.reviewText}&rdquo;
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: GARASI ANABUL (FULL CRUD) */}
      {activeTab === 'anabul' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-stone-900">Daftar Anabul Terdaftar</h2>
            <button
              type="button"
              onClick={() => openPetForm()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
            >
              <Plus className="w-4 h-4" />
              Tambah Anabul
            </button>
          </div>

          {pets.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center space-y-3">
              <p className="text-base font-bold text-stone-900">Garasi Anabul Masih Kosong</p>
              <p className="text-sm text-stone-600">
                Simpan profil hewan peliharaan Anda sekali saja untuk booking cepat kapan pun.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {pets.map((pet) => (
                <div key={pet.id} className="bg-white border border-stone-200 rounded-2xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-stone-900">{pet.namaHewan}</h3>
                      <p className="text-xs text-stone-500">
                        {pet.jenisHewan} {pet.ras ? `· ${pet.ras}` : ''} · {pet.jenisKelamin}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Edit ${pet.namaHewan}`}
                        onClick={() => openPetForm(pet)}
                        className="p-1.5 text-stone-500 hover:text-teal-700 rounded-lg"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Hapus ${pet.namaHewan}`}
                        onClick={() => handleDeletePet(pet)}
                        className="p-1.5 text-stone-500 hover:text-red-600 rounded-lg"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="text-xs text-stone-700 space-y-1">
                    <p>Umur: {pet.umurBulan || 0} bulan · Berat: {pet.beratKg || 0} kg · Steril: {pet.statusSteril ? 'Ya' : 'Belum'}</p>
                    <p>Status Vaksin: <strong>{pet.statusVaksin}</strong></p>
                    <p className="flex items-center gap-1.5">
                      <HeartPulse className="w-3.5 h-3.5 text-teal-700" />
                      <span>Kondisi: <strong>{pet.kondisiKesehatan}</strong> · Karakter: {pet.karakter}</span>
                    </p>
                    {pet.catatanAlergi && <p className="text-stone-500">Alergi: {pet.catatanAlergi}</p>}
                  </div>

                  {pet.fotoVaksinUrl && (
                    <img
                      src={pet.fotoVaksinUrl}
                      alt={`Buku Vaksin ${pet.namaHewan}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-28 object-cover rounded-xl border border-stone-200"
                    />
                  )}

                  {pet.kondisiKesehatan === 'Sakit Menular' && (
                    <a
                      href={buildWhatsAppLink(
                        cms.whatsappAdmin,
                        `Halo Admin PawGuard, anabul saya (${pet.namaHewan}) saat ini dalam kondisi sakit menular, mohon konsultasi perawatan.`,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 hover:underline"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      Konsultasi Admin (Sakit Menular)
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DAILY REPORT TIMELINE */}
      {activeTab === 'laporan' && (
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-stone-900">Timeline Laporan Harian Anabul</h2>
          {reports.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center text-sm text-stone-600">
              Belum ada kartu laporan harian yang diunggah oleh staf PawGuard.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {reports.map((rep) => (
                <article key={rep.id} className="bg-white border border-stone-200 rounded-2xl overflow-hidden">
                  {rep.mediaUrl && (
                    rep.tipeMedia === 'video' ? (
                      <video src={rep.mediaUrl} controls className="w-full h-56 object-cover bg-stone-900" />
                    ) : (
                      <img
                        src={rep.mediaUrl}
                        alt={`Laporan ${rep.petNama}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-56 object-cover"
                      />
                    )
                  )}
                  <div className="p-5 space-y-2.5">
                    <div className="flex items-center justify-between text-xs text-stone-500">
                      <span className="font-mono-nums font-semibold text-teal-800">
                        {rep.tanggalLaporan} · Sesi ke-{rep.sesiKe}
                      </span>
                      <span>Kandang {rep.kodeKandang}</span>
                    </div>
                    <h3 className="text-base font-bold text-stone-900">{rep.petNama}</h3>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2 bg-stone-50 rounded-lg">
                        <span className="text-stone-500 block">Nafsu Makan</span>
                        <span className="font-semibold text-stone-900">{rep.statusMakan}</span>
                      </div>
                      <div className="p-2 bg-stone-50 rounded-lg">
                        <span className="text-stone-500 block">Pup / Pipis</span>
                        <span className="font-semibold text-stone-900">{rep.statusPupPipis}</span>
                      </div>
                    </div>
                    {rep.catatanAktivitas && (
                      <p className="text-sm text-stone-700 leading-relaxed">{rep.catatanAktivitas}</p>
                    )}
                    <p className="text-[11px] text-stone-400">
                      Dicatat oleh {rep.diinputOlehAdminNama || 'Tim PawGuard'}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: PROFIL KONTAK */}
      {activeTab === 'profil' && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white border border-stone-200 rounded-2xl p-6 max-w-xl space-y-4"
        >
          <h2 className="text-lg font-bold text-stone-900">Pengaturan Kontak Pelanggan</h2>
          <div>
            <label htmlFor="prof-wa" className="block text-xs font-semibold text-stone-700 mb-1">
              Nomor WhatsApp Aktif
            </label>
            <input
              id="prof-wa"
              type="text"
              required
              value={noWhatsapp}
              onChange={(e) => setNoWhatsapp(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl"
            />
          </div>
          <div>
            <label htmlFor="prof-addr" className="block text-xs font-semibold text-stone-700 mb-1">
              Alamat Lengkap
            </label>
            <textarea
              id="prof-addr"
              rows={3}
              required
              value={alamat}
              onChange={(e) => setAlamat(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl"
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
          >
            {savingProfile ? 'Menyimpan...' : 'Perbarui Profil'}
          </button>
        </form>
      )}

      {/* PET CRUD MODAL */}
      {petFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pet-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/60 p-4 overflow-y-auto"
        >
          <form
            onSubmit={handleSavePet}
            className="bg-white border border-stone-200 rounded-2xl max-w-xl w-full p-6 space-y-4 my-8 shadow-xl"
          >
            <h2 id="pet-modal-title" className="text-lg font-bold text-stone-900">
              {editingPet ? `Edit Profil ${editingPet.namaHewan}` : 'Tambah Anabul Baru'}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Nama Hewan</label>
                <input
                  type="text"
                  required
                  value={petName}
                  onChange={(e) => setPetName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Jenis Hewan</label>
                <select
                  value={petType}
                  onChange={(e) => setPetType(e.target.value as PetType)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                >
                  <option value="Kucing">Kucing</option>
                  <option value="Anjing">Anjing</option>
                  <option value="Lainnya">Lainnya</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Ras / Breed</label>
                <input
                  type="text"
                  value={petBreed}
                  onChange={(e) => setPetBreed(e.target.value)}
                  placeholder="Domestik / Persia / Poodle"
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Jenis Kelamin</label>
                <select
                  value={petGender}
                  onChange={(e) => setPetGender(e.target.value as 'Jantan' | 'Betina')}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                >
                  <option value="Jantan">Jantan</option>
                  <option value="Betina">Betina</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Umur (Bulan)</label>
                <input
                  type="number"
                  min={1}
                  max={360}
                  value={petAgeMonths}
                  onChange={(e) => setPetAgeMonths(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Berat Badan (Kg)</label>
                <input
                  type="number"
                  step="0.1"
                  min={0.2}
                  max={100}
                  value={petWeightKg}
                  onChange={(e) => setPetWeightKg(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Status Vaksin</label>
                <select
                  value={petVaccine}
                  onChange={(e) => setPetVaccine(e.target.value as VaccineStatus)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                >
                  <option value="Lengkap">Lengkap</option>
                  <option value="Dosis Pertama">Dosis Pertama</option>
                  <option value="Belum">Belum</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Kondisi Kesehatan</label>
                <select
                  value={petHealth}
                  onChange={(e) => setPetHealth(e.target.value as HealthCondition)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                >
                  <option value="Sehat">Sehat</option>
                  <option value="Butuh Perhatian Khusus">Butuh Perhatian Khusus</option>
                  <option value="Sakit Menular">Sakit Menular</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Karakter Perilaku</label>
                <select
                  value={petCharacter}
                  onChange={(e) => setPetCharacter(e.target.value as PetCharacter)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
                >
                  <option value="Ramah">Ramah</option>
                  <option value="Pemalu">Pemalu</option>
                  <option value="Aktif">Aktif</option>
                  <option value="Agresif">Agresif</option>
                </select>
              </div>
              <div className="flex items-center gap-2 pt-5">
                <input
                  id="pet-steril"
                  type="checkbox"
                  checked={petSteril}
                  onChange={(e) => setPetSteril(e.target.checked)}
                  className="accent-teal-700"
                />
                <label htmlFor="pet-steril" className="text-xs font-semibold text-stone-700">
                  Sudah Steril / Kebiri
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Catatan Alergi / Medis</label>
              <input
                type="text"
                value={petAllergy}
                onChange={(e) => setPetAllergy(e.target.value)}
                placeholder="Mis. Alergi ayam, butuh obat tetes mata pagi"
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                <span className="inline-flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5" />
                  Foto Buku Vaksin (Opsional)
                </span>
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setPetVaxFile(e.target.files?.[0] || null)}
                className="w-full text-xs text-stone-600"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPetFormOpen(false)}
                className="px-4 py-2 text-sm font-medium text-stone-700 bg-stone-100 rounded-xl"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingPet}
                className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
              >
                {savingPet ? 'Menyimpan...' : 'Simpan Profil Anabul'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EXTEND STAY MODAL */}
      {extendBooking && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="bg-white border border-stone-200 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h2 className="text-lg font-bold text-stone-900">Perpanjang Durasi Menginap</h2>
            <p className="text-xs text-stone-600">
              {extendBooking.kodeBooking} · Check-out saat ini:{' '}
              <strong className="font-mono-nums">{extendBooking.tglCheckout.slice(0, 10)}</strong>
            </p>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Tanggal Check-Out Baru</label>
              <input
                type="date"
                value={newCheckoutDate}
                onChange={(e) => setNewCheckoutDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
              />
            </div>

            {extendAnalysis && !extendAnalysis.valid && (
              <p className="text-xs text-red-700">{extendAnalysis.error}</p>
            )}

            {extendAnalysis?.valid && (
              <div className="bg-[#FAF9F6] border border-stone-200 rounded-xl p-3.5 text-xs space-y-2">
                <p>
                  Tambahan: <strong>{extendAnalysis.extraNights} malam</strong> · Selisih Biaya:{' '}
                  <strong className="font-mono-nums text-teal-800">{formatRupiah(extendAnalysis.extraCost)}</strong>
                </p>
                {extendAnalysis.sameCageFree ? (
                  <p className="text-teal-700 font-semibold">
                    Kandang {extendBooking.kodeKandang} masih tersedia pada tanggal tambahan tersebut.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-amber-800 font-semibold">
                      Kandang {extendBooking.kodeKandang} sudah terisi tamu lain. Pilih kandang pengganti:
                    </p>
                    <select
                      value={alternateCageId}
                      onChange={(e) => setAlternateCageId(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg"
                    >
                      <option value="">-- Pilih Kandang Kosong --</option>
                      {extendAnalysis.altCages.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.kodeKandang} ({c.namaZona})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setExtendBooking(null)}
                className="px-4 py-2 text-sm font-medium bg-stone-100 rounded-xl"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!extendAnalysis?.valid || extending || (!extendAnalysis.sameCageFree && !alternateCageId)}
                onClick={handleConfirmExtend}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-xl disabled:opacity-50"
              >
                {extending ? 'Memproses...' : 'Konfirmasi Perpanjangan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REVIEW MODAL */}
      {reviewBooking && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/60 p-4">
          <form onSubmit={handleSubmitReview} className="bg-white border border-stone-200 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h2 className="text-lg font-bold text-stone-900">Beri Ulasan untuk {reviewBooking.petNama}</h2>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setReviewRating(star)}
                  className={`px-3 py-1.5 rounded-lg border text-sm font-bold ${
                    reviewRating >= star ? 'bg-amber-100 border-amber-400 text-amber-800' : 'border-stone-200'
                  }`}
                >
                  {star}★
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              required
              value={reviewText}
              onChange={(e) => setReviewText(e.target.value)}
              placeholder="Ceritakan pengalaman menitipkan anabul di PawGuard..."
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReviewBooking(null)} className="px-4 py-2 text-sm bg-stone-100 rounded-xl">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-xl">
                Kirim Ulasan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* BOOKING WIZARD & CHECKOUT MODALS */}
      {wizardOpen && (
        <BookingWizardModal
          userProfile={userProfile}
          pets={pets}
          packages={packages}
          cages={cages}
          slots={slots}
          operational={operational}
          cms={cms}
          initialPreset={initialBookingPreset}
          onClose={() => {
            setWizardOpen(false);
            onClearInitialPreset();
          }}
          onBookingCreated={(bk) => {
            setWizardOpen(false);
            onClearInitialPreset();
            setCheckoutBooking(bk);
          }}
        />
      )}

      {checkoutBooking && (
        <UserCheckoutModal
          booking={checkoutBooking}
          operational={operational}
          onClose={() => setCheckoutBooking(null)}
        />
      )}
    </main>
  );
}
