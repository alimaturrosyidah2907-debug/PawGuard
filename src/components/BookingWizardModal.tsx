import { useMemo, useState } from 'react';
import { doc, writeBatch } from 'firebase/firestore';
import { AlertTriangle, CheckCircle2, MessageCircle, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase-config';
import type {
  BookingRecord,
  CageSlot,
  CageUnit,
  CmsSettings,
  OperationalSettings,
  PackagePlan,
  PetProfile,
  UserProfile,
} from '../types/pawguard';
import {
  buildCheckinTimestamp,
  buildCheckoutTimestamp,
  buildWhatsAppLink,
  calculateBookingNightsAndCost,
  formatRupiah,
  generateBookingCode,
  isCageConflicting,
  validatePetForPackage,
} from '../utils/pawguardLogic';
import { useToast } from './ToastProvider';

function addDaysStr(baseDate: string, days: number): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

interface Props {
  userProfile: UserProfile;
  pets: PetProfile[];
  packages: PackagePlan[];
  cages: CageUnit[];
  slots: CageSlot[];
  operational: OperationalSettings;
  cms: CmsSettings;
  initialPreset?: {
    packageId?: string;
    petType?: 'Kucing' | 'Anjing';
    checkinDate?: string;
    checkoutDate?: string;
  } | null;
  onClose: () => void;
  onBookingCreated: (booking: BookingRecord) => void;
}

export function BookingWizardModal({
  userProfile,
  pets,
  packages,
  cages,
  slots,
  operational,
  cms,
  initialPreset,
  onClose,
  onBookingCreated,
}: Props) {
  const { showToast } = useToast();
  const activePackages = useMemo(
    () => packages.filter((p) => p.isActive).sort((a, b) => a.hargaPerMalam - b.hargaPerMalam),
    [packages],
  );

  const defaultCheckin = initialPreset?.checkinDate || addDaysStr(new Date().toISOString().slice(0, 10), 1);
  const defaultCheckout = initialPreset?.checkoutDate || addDaysStr(defaultCheckin, 2);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [selectedPetId, setSelectedPetId] = useState<string>(pets[0]?.id || '');
  const [selectedPkgId, setSelectedPkgId] = useState<string>(
    initialPreset?.packageId || activePackages[0]?.id || '',
  );
  const [checkinDate, setCheckinDate] = useState<string>(defaultCheckin);
  const [checkoutDate, setCheckoutDate] = useState<string>(defaultCheckout);
  const [selectedCageId, setSelectedCageId] = useState<string>('');
  const [jenisPembayaran, setJenisPembayaran] = useState<'DP 50%' | 'Lunas 100%'>('DP 50%');
  const [catatanUser, setCatatanUser] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedPet = pets.find((p) => p.id === selectedPetId) || null;
  const selectedPkg = activePackages.find((p) => p.id === selectedPkgId) || activePackages[0] || null;

  const eligibility = useMemo(() => {
    if (!selectedPet || !selectedPkg) return null;
    return validatePetForPackage(selectedPet, selectedPkg);
  }, [selectedPet, selectedPkg]);

  const cost = useMemo(() => {
    if (!selectedPkg) return null;
    return calculateBookingNightsAndCost({
      checkinDateStr: checkinDate,
      checkoutDateStr: checkoutDate,
      hargaPerMalam: selectedPkg.hargaPerMalam,
      minimalHariBonusGrooming: selectedPkg.minimalHariBonusGrooming,
      jenisPembayaran,
    });
  }, [selectedPkg, checkinDate, checkoutDate, jenisPembayaran]);

  const cageStatuses = useMemo(() => {
    if (!selectedPkg || !selectedPet || !cost?.valid) return [];
    const reqIn = buildCheckinTimestamp(checkinDate, operational.jamCheckinDefault).getTime();
    const reqOut = buildCheckoutTimestamp(checkoutDate, operational.jamCheckoutDefault).getTime();
    const petCategory = selectedPet.jenisHewan === 'Anjing' ? 'Anjing' : 'Kucing';

    return cages
      .filter((c) => c.isActive && c.packageId === selectedPkg.id && c.jenisHewan === petCategory)
      .map((cage) => {
        if (cage.statusFisik === 'maintenance') {
          return { cage, available: false, statusText: 'Maintenance' };
        }
        const conflict = isCageConflicting({
          cageId: cage.id,
          requestedCheckinMs: reqIn,
          requestedCheckoutMs: reqOut,
          jedaSterilisasiJam: operational.jedaSterilisasiJam,
          slots,
        });
        if (!conflict.hasConflict) {
          return { cage, available: true, statusText: 'Tersedia' };
        }
        return {
          cage,
          available: false,
          statusText:
            conflict.reason === 'sterilisasi'
              ? 'Jeda Sterilisasi 2 Jam'
              : conflict.reason === 'locked'
                ? 'Sedang Dikunci Tamu Lain'
                : 'Terisi',
        };
      });
  }, [selectedPkg, selectedPet, cost, cages, checkinDate, checkoutDate, operational, slots]);

  const availableCages = cageStatuses.filter((s) => s.available);

  // Suggest next open date if selected range is full
  const alternativeDatesHint = useMemo(() => {
    if (!selectedPkg || !selectedPet || !cost?.valid || availableCages.length > 0) return null;
    const nights = cost.totalMalam;
    const petCategory = selectedPet.jenisHewan === 'Anjing' ? 'Anjing' : 'Kucing';
    const matchingCages = cages.filter(
      (c) => c.isActive && c.statusFisik === 'ready' && c.packageId === selectedPkg.id && c.jenisHewan === petCategory,
    );
    if (matchingCages.length === 0) return null;

    for (let shift = 1; shift <= 14; shift++) {
      const altIn = addDaysStr(checkinDate, shift);
      const altOut = addDaysStr(altIn, nights);
      const reqIn = buildCheckinTimestamp(altIn, operational.jamCheckinDefault).getTime();
      const reqOut = buildCheckoutTimestamp(altOut, operational.jamCheckoutDefault).getTime();
      const hasAny = matchingCages.some(
        (c) =>
          !isCageConflicting({
            cageId: c.id,
            requestedCheckinMs: reqIn,
            requestedCheckoutMs: reqOut,
            jedaSterilisasiJam: operational.jedaSterilisasiJam,
            slots,
          }).hasConflict,
      );
      if (hasAny) {
        return { altIn, altOut };
      }
    }
    return null;
  }, [selectedPkg, selectedPet, cost, availableCages.length, cages, checkinDate, operational, slots]);

  const handleConfirmBooking = async () => {
    if (!selectedPet || !selectedPkg || !cost?.valid || !selectedCageId) return;
    const chosenCage = cages.find((c) => c.id === selectedCageId);
    if (!chosenCage) return;

    const reqInDate = buildCheckinTimestamp(checkinDate, operational.jamCheckinDefault);
    const reqOutDate = buildCheckoutTimestamp(checkoutDate, operational.jamCheckoutDefault);
    const sterilEndDate = new Date(reqOutDate.getTime() + operational.jedaSterilisasiJam * 3600 * 1000);

    // Final real-time re-check before atomic commit
    const conflictNow = isCageConflicting({
      cageId: chosenCage.id,
      requestedCheckinMs: reqInDate.getTime(),
      requestedCheckoutMs: reqOutDate.getTime(),
      jedaSterilisasiJam: operational.jedaSterilisasiJam,
      slots,
    });
    if (conflictNow.hasConflict) {
      showToast('Kandang baru saja dipilih pelanggan lain. Silakan pilih kandang tersedia lainnya.', 'error');
      setStep(3);
      return;
    }

    setSubmitting(true);
    const now = new Date();
    const bookingId = `bk_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
    const slotId = `slot_${bookingId}`;
    const batasWaktuBayar = new Date(now.getTime() + (operational.batasBayarMenit || 120) * 60 * 1000);
    const lockExpiresMs = now.getTime() + (operational.slotLockMenit || 15) * 60 * 1000;

    const newBooking: BookingRecord = {
      id: bookingId,
      kodeBooking: generateBookingCode(now),
      userId: userProfile.uid,
      userNama: userProfile.namaLengkap,
      userWhatsapp: userProfile.noWhatsapp || '',
      petId: selectedPet.id,
      petNama: selectedPet.namaHewan,
      petJenis: selectedPet.jenisHewan,
      cageId: chosenCage.id,
      kodeKandang: chosenCage.kodeKandang,
      packageId: selectedPkg.id,
      namaPaket: selectedPkg.namaPaket,
      hargaDealPerMalam: selectedPkg.hargaPerMalam,
      dendaDealPerJam: selectedPkg.dendaPerJam,
      tglCheckin: reqInDate.toISOString(),
      tglCheckout: reqOutDate.toISOString(),
      waktuSelesaiSterilisasi: sterilEndDate.toISOString(),
      totalMalam: cost.totalMalam,
      biayaPaket: cost.biayaPaket,
      biayaTambahan: 0,
      dendaKeterlambatan: 0,
      totalTagihan: cost.biayaPaket,
      jenisPembayaran,
      nominalWajibBayar: cost.nominalWajibBayar,
      nominalSudahBayar: 0,
      sisaTagihan: cost.biayaPaket,
      statusBooking: 'pending_payment',
      batasWaktuBayar: batasWaktuBayar.toISOString(),
      catatanUser: catatanUser.trim(),
      createdAt: now.toISOString(),
    };

    const newSlot: CageSlot = {
      id: slotId,
      cageId: chosenCage.id,
      bookingId,
      userId: userProfile.uid,
      tglCheckinMs: reqInDate.getTime(),
      tglCheckoutMs: reqOutDate.getTime(),
      waktuSelesaiSterilisasiMs: sterilEndDate.getTime(),
      statusBooking: 'pending_payment',
      expiresAtMs: Math.max(lockExpiresMs, batasWaktuBayar.getTime()),
    };

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'bookings', bookingId), newBooking);
      batch.set(doc(db, 'cage_slots', slotId), newSlot);
      await batch.commit();

      showToast(`Pesanan ${newBooking.kodeBooking} berhasil dibuat! Selesaikan pembayaran sebelum waktu habis.`, 'success');
      onBookingCreated(newBooking);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `bookings/${bookingId}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="wizard-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/60 p-4 overflow-y-auto"
    >
      <div className="bg-white border border-stone-200 rounded-2xl max-w-2xl w-full p-6 space-y-6 my-8 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 pb-4">
          <div>
            <p className="text-xs font-semibold text-teal-800">Langkah {step} dari 4</p>
            <h2 id="wizard-title" className="text-xl font-bold text-stone-900">
              Wizard Booking Penitipan Anti-Bentrok
            </h2>
          </div>
          <button
            type="button"
            aria-label="Tutup wizard booking"
            onClick={onClose}
            className="p-1.5 text-stone-400 hover:text-stone-700 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="grid grid-cols-4 gap-2 text-xs font-semibold">
          {['1. Pilih Anabul', '2. Jadwal & Paket', '3. Pilih Kandang', '4. Konfirmasi'].map((label, i) => (
            <div
              key={label}
              className={`py-2 px-2 rounded-lg text-center border ${
                step === i + 1
                  ? 'bg-teal-700 text-white border-teal-700'
                  : step > i + 1
                    ? 'bg-teal-50 text-teal-800 border-teal-200'
                    : 'bg-stone-50 text-stone-500 border-stone-200'
              }`}
            >
              {label}
            </div>
          ))}
        </div>

        {/* STEP 1: SELECT PET */}
        {step === 1 && (
          <div className="space-y-4">
            {pets.length === 0 ? (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900">
                Anda belum menambahkan profil anabul di Garasi Anabul. Tambahkan hewan peliharaan terlebih dahulu sebelum melakukan booking.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {pets.map((pet) => {
                  const selected = pet.id === selectedPetId;
                  const contagious = pet.kondisiKesehatan === 'Sakit Menular';
                  return (
                    <button
                      key={pet.id}
                      type="button"
                      onClick={() => setSelectedPetId(pet.id)}
                      className={`text-left p-4 rounded-xl border transition-colors ${
                        selected
                          ? 'border-teal-700 bg-teal-50/60'
                          : 'border-stone-200 hover:bg-stone-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-stone-900">{pet.namaHewan}</span>
                        <span className="text-xs text-stone-500">{pet.jenisHewan}</span>
                      </div>
                      <p className="text-xs text-stone-600 mt-1">
                        Vaksin: {pet.statusVaksin} · Kondisi: {pet.kondisiKesehatan}
                      </p>
                      {contagious && (
                        <p className="text-xs font-semibold text-red-700 mt-1.5">
                          Perlu konsultasi Admin (Sakit Menular)
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {selectedPet?.kondisiKesehatan === 'Sakit Menular' && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-3">
                <div className="flex items-start gap-2.5 text-red-800 text-sm">
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                  <p>
                    Anabul dengan kondisi <strong>Sakit Menular</strong> diblokir dari booking reguler demi keamanan tamu lain. Konsultasikan langsung dengan Admin PawGuard untuk penanganan isolasi khusus.
                  </p>
                </div>
                <a
                  href={buildWhatsAppLink(
                    cms.whatsappAdmin,
                    `Halo Admin PawGuard, anabul saya (${selectedPet.namaHewan} - ${selectedPet.jenisHewan}) sedang dalam kondisi sakit menular. Apakah tersedia ruang isolasi khusus?`,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800"
                >
                  <MessageCircle className="w-4 h-4" />
                  Konsultasi ke WhatsApp Admin
                </a>
              </div>
            )}
          </div>
        )}

        {/* STEP 2: SCHEDULE & PACKAGE */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="wiz-in" className="block text-xs font-semibold text-stone-700 mb-1">
                  Tanggal Check-In ({operational.jamCheckinDefault} WIB)
                </label>
                <input
                  id="wiz-in"
                  type="date"
                  value={checkinDate}
                  onChange={(e) => {
                    setCheckinDate(e.target.value);
                    setSelectedCageId('');
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl"
                />
              </div>
              <div>
                <label htmlFor="wiz-out" className="block text-xs font-semibold text-stone-700 mb-1">
                  Tanggal Check-Out ({operational.jamCheckoutDefault} WIB)
                </label>
                <input
                  id="wiz-out"
                  type="date"
                  value={checkoutDate}
                  onChange={(e) => {
                    setCheckoutDate(e.target.value);
                    setSelectedCageId('');
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl"
                />
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-stone-700 mb-2">Pilih Paket Suite</span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {activePackages.map((pkg) => {
                  const active = pkg.id === selectedPkg?.id;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => {
                        setSelectedPkgId(pkg.id);
                        setSelectedCageId('');
                      }}
                      className={`text-left p-3.5 rounded-xl border transition-colors ${
                        active ? 'border-teal-700 bg-teal-50/70' : 'border-stone-200 hover:bg-stone-50'
                      }`}
                    >
                      <p className="font-bold text-stone-900">{pkg.namaPaket}</p>
                      <p className="text-sm font-bold font-mono-nums text-teal-800 mt-1">
                        {formatRupiah(pkg.hargaPerMalam)}/malam
                      </p>
                      <p className="text-[11px] text-stone-500 mt-1">{pkg.syaratVaksin}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {eligibility && !eligibility.eligible && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900">
                {eligibility.reason}
              </div>
            )}

            {cost && !cost.valid && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs text-red-800">
                {cost.error}
              </div>
            )}
          </div>
        )}

        {/* STEP 3: VISUAL CAGE SELECTION */}
        {step === 3 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-stone-600">
              <span>
                Menampilkan kandang {selectedPet?.jenisHewan} · Paket {selectedPkg?.namaPaket}
              </span>
              <span className="font-mono-nums">
                Jeda sterilisasi otomatis {operational.jedaSterilisasiJam} jam diperhitungkan
              </span>
            </div>

            {cageStatuses.length === 0 ? (
              <div className="p-6 bg-stone-50 border border-stone-200 rounded-xl text-sm text-stone-600 text-center">
                Belum ada unit kandang terdaftar untuk kombinasi paket dan jenis hewan ini.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {cageStatuses.map(({ cage, available, statusText }) => {
                  const chosen = cage.id === selectedCageId;
                  return (
                    <button
                      key={cage.id}
                      type="button"
                      disabled={!available}
                      onClick={() => setSelectedCageId(cage.id)}
                      className={`p-3.5 rounded-xl border text-left transition-colors ${
                        !available
                          ? 'bg-stone-100 border-stone-200 text-stone-400 cursor-not-allowed'
                          : chosen
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'bg-white border-stone-300 hover:border-teal-600'
                      }`}
                    >
                      <p className="font-bold font-mono-nums text-sm">{cage.kodeKandang}</p>
                      <p className={`text-xs mt-0.5 ${chosen ? 'text-teal-100' : 'text-stone-500'}`}>
                        {cage.namaZona}
                      </p>
                      <p
                        className={`text-[11px] font-semibold mt-2 ${
                          chosen
                            ? 'text-white'
                            : available
                              ? 'text-teal-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {statusText}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            {alternativeDatesHint && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-amber-900">
                  Seluruh kandang di tanggal pilihan Anda penuh. Tersedia slot terdekat pada{' '}
                  <strong className="font-mono-nums">
                    {alternativeDatesHint.altIn} s/d {alternativeDatesHint.altOut}
                  </strong>
                  .
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setCheckinDate(alternativeDatesHint.altIn);
                    setCheckoutDate(alternativeDatesHint.altOut);
                    setSelectedCageId('');
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 whitespace-nowrap"
                >
                  Pakai Tanggal Alternatif
                </button>
              </div>
            )}
          </div>
        )}

        {/* STEP 4: PAYMENT OPTION & PRICE LOCK */}
        {step === 4 && cost?.valid && selectedPkg && selectedPet && (
          <div className="space-y-4">
            <div className="bg-[#FAF9F6] border border-stone-200 rounded-xl p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-stone-600">Anabul & Kandang</span>
                <span className="font-bold text-stone-900">
                  {selectedPet.namaHewan} · {cages.find((c) => c.id === selectedCageId)?.kodeKandang}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-600">Jadwal Menginap</span>
                <span className="font-mono-nums font-semibold text-stone-900">
                  {checkinDate} ({operational.jamCheckinDefault}) – {checkoutDate} ({operational.jamCheckoutDefault})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-600">Harga Deal Terkunci ({cost.totalMalam} malam)</span>
                <span className="font-mono-nums font-bold text-stone-900">
                  {formatRupiah(cost.biayaPaket)}
                </span>
              </div>
              {cost.bonusGrooming && (
                <p className="text-xs font-semibold text-teal-700 flex items-center gap-1.5 pt-1">
                  <CheckCircle2 className="w-4 h-4" />
                  Termasuk bonus Gratis Mandi Grooming Sehat!
                </p>
              )}
            </div>

            <div>
              <span className="block text-xs font-semibold text-stone-700 mb-1.5">Opsi Pembayaran</span>
              <div className="grid grid-cols-2 gap-3">
                {(['DP 50%', 'Lunas 100%'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setJenisPembayaran(opt)}
                    className={`p-3 rounded-xl border text-left ${
                      jenisPembayaran === opt
                        ? 'border-teal-700 bg-teal-50/70'
                        : 'border-stone-200 hover:bg-stone-50'
                    }`}
                  >
                    <p className="font-bold text-sm text-stone-900">{opt}</p>
                    <p className="text-xs text-stone-600 mt-0.5">
                      {opt === 'DP 50%' ? 'Pelunasan saat check-in' : 'Langsung lunas di awal'}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="wiz-notes" className="block text-xs font-semibold text-stone-700 mb-1">
                Catatan Khusus (Opsional)
              </label>
              <textarea
                id="wiz-notes"
                rows={2}
                value={catatanUser}
                onChange={(e) => setCatatanUser(e.target.value)}
                placeholder="Jadwal makan, kebiasaan tidur, atau pesan untuk penjaga..."
                className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-xl"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-stone-200">
              <span className="text-sm font-semibold text-stone-700">Nominal Wajib Transfer</span>
              <span className="text-xl font-extrabold font-mono-nums text-teal-800">
                {formatRupiah(cost.nominalWajibBayar)}
              </span>
            </div>
          </div>
        )}

        {/* Footer Controls */}
        <div className="flex items-center justify-between pt-4 border-t border-stone-200">
          <button
            type="button"
            onClick={() => (step > 1 ? setStep((s) => (s - 1) as 1 | 2 | 3 | 4) : onClose())}
            className="px-4 py-2 text-sm font-semibold text-stone-700 bg-stone-100 rounded-xl hover:bg-stone-200"
          >
            {step > 1 ? 'Kembali' : 'Batal'}
          </button>

          {step < 4 ? (
            <button
              type="button"
              disabled={
                (step === 1 && (!selectedPet || selectedPet.kondisiKesehatan === 'Sakit Menular')) ||
                (step === 2 && (!eligibility?.eligible || !cost?.valid)) ||
                (step === 3 && !selectedCageId)
              }
              onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3 | 4)}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 disabled:opacity-50"
            >
              Lanjut
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirmBooking}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 disabled:opacity-50"
            >
              {submitting ? 'Mengunci Kandang...' : 'Kunci Pesanan & Lanjut Bayar'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
