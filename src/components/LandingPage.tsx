import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRight,
  Calculator,
  Calendar,
  Check,
  ChevronDown,
  ExternalLink,
  MapPin,
  MessageCircle,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  CageSlot,
  CageUnit,
  CmsSettings,
  OperationalSettings,
  PackagePlan,
} from '../types/pawguard';
import {
  buildCheckinTimestamp,
  buildCheckoutTimestamp,
  buildMapExternalUrl,
  buildWhatsAppLink,
  calculateBookingNightsAndCost,
  formatRupiah,
  isCageConflicting,
  resolveAssetUrl,
  resolveMapEmbedUrl,
} from '../utils/pawguardLogic';
import { PetHotel3DViewport } from './PetHotel3DViewport';

const HERO_IMG = '/src/assets/images/hero_pet_hotel_suite_1796693846612.jpg';
const PACKAGE_IMAGE_MAP: Record<string, string> = {
  basic: '/src/assets/images/suite_basic_cabin_1796693848239.jpg',
  vip: '/src/assets/images/suite_vip_glass_1796693846876.jpg',
  vvip: '/src/assets/images/suite_vvip_royal_1796693846898.jpg',
};

function todayPlusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

interface LandingPageProps {
  cms: CmsSettings;
  operational: OperationalSettings;
  packages: PackagePlan[];
  cages: CageUnit[];
  slots: CageSlot[];
  user: User | null;
  loadingCatalog: boolean;
  onStartBooking: (preset?: {
    packageId?: string;
    petType?: 'Kucing' | 'Anjing';
    checkinDate?: string;
    checkoutDate?: string;
  }) => void;
  onSeedInitialData?: () => Promise<void>;
  canSeed?: boolean;
}

export function LandingPage({
  cms,
  operational,
  packages,
  cages,
  slots,
  loadingCatalog,
  onStartBooking,
  onSeedInitialData,
  canSeed,
}: LandingPageProps) {
  const activePackages = useMemo(
    () =>
      packages
        .filter((p) => p.isActive)
        .sort((a, b) => a.hargaPerMalam - b.hargaPerMalam),
    [packages],
  );

  const [calcPetType, setCalcPetType] = useState<'Kucing' | 'Anjing'>('Kucing');
  const [selectedPkgId, setSelectedPkgId] = useState<string>('');
  const [checkinDate, setCheckinDate] = useState<string>(() => todayPlusDays(1));
  const [checkoutDate, setCheckoutDate] = useState<string>(() => todayPlusDays(3));
  const [paymentMode, setPaymentMode] = useState<'DP 50%' | 'Lunas 100%'>('DP 50%');

  const [waSenderName, setWaSenderName] = useState('');
  const [waPetDetail, setWaPetDetail] = useState('');
  const [waQuestion, setWaQuestion] = useState('');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [failedHeroUrl, setFailedHeroUrl] = useState<string | null>(null);

  const effectiveHeroUrl = resolveAssetUrl(cms.heroImageUrl || HERO_IMG);
  const heroImgFailed = failedHeroUrl === effectiveHeroUrl;
  const galleryItems = cms.galeriList || [];

  const selectedPackage =
    activePackages.find((p) => p.id === selectedPkgId) || activePackages[0] || null;

  const costSummary = useMemo(() => {
    if (!selectedPackage) return null;
    return calculateBookingNightsAndCost({
      checkinDateStr: checkinDate,
      checkoutDateStr: checkoutDate,
      hargaPerMalam: selectedPackage.hargaPerMalam,
      minimalHariBonusGrooming: selectedPackage.minimalHariBonusGrooming,
      jenisPembayaran: paymentMode,
    });
  }, [selectedPackage, checkinDate, checkoutDate, paymentMode]);

  const availableCagesCount = useMemo(() => {
    if (!selectedPackage || !costSummary?.valid) return 0;
    const checkinMs = buildCheckinTimestamp(checkinDate, operational.jamCheckinDefault).getTime();
    const checkoutMs = buildCheckoutTimestamp(checkoutDate, operational.jamCheckoutDefault).getTime();
    const matching = cages.filter(
      (c) =>
        c.isActive &&
        c.statusFisik === 'ready' &&
        c.packageId === selectedPackage.id &&
        c.jenisHewan === calcPetType,
    );
    return matching.filter(
      (c) =>
        !isCageConflicting({
          cageId: c.id,
          requestedCheckinMs: checkinMs,
          requestedCheckoutMs: checkoutMs,
          jedaSterilisasiJam: operational.jedaSterilisasiJam,
          slots,
        }).hasConflict,
    ).length;
  }, [selectedPackage, costSummary, cages, calcPetType, checkinDate, checkoutDate, operational, slots]);

  const handleSelectPackageFrom3D = (pkgName: string) => {
    const match = activePackages.find(
      (p) => p.namaPaket.toLowerCase() === pkgName.toLowerCase(),
    );
    if (match) {
      setSelectedPkgId(match.id);
    }
    document.getElementById('kalkulator')?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleSendWhatsAppInquiry = (e: React.FormEvent) => {
    e.preventDefault();
    const msg = [
      `Halo Admin ${cms.headerBrand || 'PawGuard'},`,
      waSenderName ? `Nama saya: ${waSenderName}` : '',
      waPetDetail ? `Data Anabul: ${waPetDetail}` : '',
      `Pertanyaan: ${waQuestion || 'Saya ingin menanyakan ketersediaan kamar penitipan.'}`,
    ]
      .filter(Boolean)
      .join('\n');
    const url = buildWhatsAppLink(cms.whatsappAdmin, msg);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <main className="bg-[#FAF9F6]">
      {/* 1. HERO SECTION */}
      <section id="beranda" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            {cms.heroPromoBadge && (
              <p className="text-xs font-semibold text-amber-800 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{cms.heroPromoBadge}</span>
              </p>
            )}
            <h1 className="text-balance text-[clamp(2.15rem,3.6vw,3.3rem)] font-extrabold tracking-tight text-stone-900 leading-[1.12]">
              {cms.heroTitle}
            </h1>
            <p className="text-base sm:text-lg text-stone-600 leading-relaxed max-w-xl">
              {cms.heroSubtitle}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onStartBooking()}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 transition-colors whitespace-nowrap"
              >
                Booking Penitipan Sekarang
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => document.getElementById('kalkulator')?.scrollIntoView({ behavior: 'smooth' })}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-stone-800 bg-white border border-stone-300 rounded-xl hover:bg-stone-50 transition-colors whitespace-nowrap"
              >
                <Calculator className="w-4 h-4 text-teal-700" />
                Simulasi Biaya
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 min-h-[280px] lg:min-h-[400px]">
            {heroImgFailed ? (
              <div className="w-full h-full rounded-2xl bg-gradient-to-br from-teal-800 to-stone-800 flex items-center justify-center p-8 text-white">
                <p className="text-lg font-bold">PawGuard Pet Hotel Lounge</p>
              </div>
            ) : (
              <img
                key={effectiveHeroUrl}
                src={effectiveHeroUrl}
                alt="Interior ruang penitipan hewan modern PawGuard"
                referrerPolicy="no-referrer"
                onError={() => setFailedHeroUrl(effectiveHeroUrl)}
                className="w-full h-full object-cover rounded-2xl border border-stone-200"
              />
            )}
          </div>
        </div>

        {/* 4-Column Operational Standards Strip */}
        <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-stone-200 rounded-2xl bg-white divide-y sm:divide-y-0 sm:divide-x divide-stone-200">
          <div className="p-5">
            <p className="text-xs font-semibold text-teal-800">Jadwal Standar</p>
            <p className="text-base font-bold text-stone-900 mt-1 font-mono-nums">
              In {operational.jamCheckinDefault} · Out {operational.jamCheckoutDefault}
            </p>
            <p className="text-xs text-stone-500 mt-1">Toleransi jemput {operational.toleransiTelatMenit} menit</p>
          </div>
          <div className="p-5">
            <p className="text-xs font-semibold text-teal-800">Sterilisasi Wajib</p>
            <p className="text-base font-bold text-stone-900 mt-1 font-mono-nums">
              Jeda {operational.jedaSterilisasiJam} Jam Antar Tamu
            </p>
            <p className="text-xs text-stone-500 mt-1">Disinfektan menyeluruh sebelum masuk</p>
          </div>
          <div className="p-5">
            <p className="text-xs font-semibold text-teal-800">Daily Report Card</p>
            <p className="text-base font-bold text-stone-900 mt-1">Foto, Video & Nafsu Makan</p>
            <p className="text-xs text-stone-500 mt-1">Pemantauan langsung via web & WhatsApp</p>
          </div>
          <div className="p-5">
            <p className="text-xs font-semibold text-teal-800">Zona Terpisah</p>
            <p className="text-base font-bold text-stone-900 mt-1">Kucing & Anjing Terisolasi</p>
            <p className="text-xs text-stone-500 mt-1">Mengurangi stres dan menjaga ketenangan</p>
          </div>
        </div>
      </section>

      {/* 2. INTERACTIVE THREE.JS 3D PET HOTEL */}
      <section id="tur-3d" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-teal-800">Tur Interaktif 3D</p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-stone-900 tracking-tight">
              Jelajahi Sayap Kamar & Taman Bermain PawGuard
            </h2>
          </div>
          <p className="text-sm text-stone-600 max-w-md">
            Putar sudut pandang dengan mouse atau klik langsung model kabin Basic, VIP Kaca, dan VVIP Royal untuk memeriksa ketersediaan.
          </p>
        </div>

        <PetHotel3DViewport
          packages={activePackages}
          cages={cages}
          slots={slots}
          onSelectPackageForAction={handleSelectPackageFrom3D}
        />
      </section>

      {/* 3. KATALOG PAKET REAL-TIME */}
      <section id="paket" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-teal-800">Katalog Paket Real-Time</p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-stone-900 tracking-tight">
              Pilihan Kamar Sesuai Kebutuhan Anabul
            </h2>
          </div>
          {canSeed && onSeedInitialData && activePackages.length === 0 && (
            <button
              type="button"
              onClick={onSeedInitialData}
              className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 transition-colors"
            >
              Inisialisasi Katalog Awal ke Firestore
            </button>
          )}
        </div>

        {loadingCatalog ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-96 rounded-2xl bg-stone-200/70 animate-pulse" />
            ))}
          </div>
        ) : activePackages.length === 0 ? (
          <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center space-y-3">
            <p className="text-base font-bold text-stone-900">Katalog Paket Belum Tersedia</p>
            <p className="text-sm text-stone-600 max-w-md mx-auto">
              Daftar paket penginapan dan ketersediaan kamar sedang disiapkan oleh tim pengelola PawGuard.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {activePackages.map((pkg) => {
              const imgPath = resolveAssetUrl(pkg.fotoUrl || PACKAGE_IMAGE_MAP[pkg.namaPaket.toLowerCase()]);
              const pkgCages = cages.filter((c) => c.isActive && c.packageId === pkg.id);
              return (
                <article
                  key={pkg.id}
                  className="bg-white border border-stone-200 rounded-2xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-[4/3] bg-stone-100 overflow-hidden">
                    {imgPath ? (
                      <img
                        src={imgPath}
                        alt={`Kamar Paket ${pkg.namaPaket} PawGuard`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-teal-50 to-amber-50 flex items-center justify-center p-6">
                        <span className="text-xl font-extrabold text-teal-800">
                          Suite {pkg.namaPaket}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="p-6 flex-1 flex flex-col justify-between space-y-5">
                    <div className="space-y-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-xl font-bold text-stone-900">Paket {pkg.namaPaket}</h3>
                        <span className="text-xs text-stone-500">
                          {pkg.kategoriHewan} · {pkgCages.length} unit
                        </span>
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-2xl font-extrabold text-teal-800 font-mono-nums">
                          {formatRupiah(pkg.hargaPerMalam)}
                        </span>
                        <span className="text-xs text-stone-500">/ malam</span>
                      </div>
                      <p className="text-sm text-stone-600 leading-relaxed">{pkg.deskripsi}</p>

                      <div className="text-xs text-stone-600 pt-2 border-t border-stone-100 space-y-1">
                        <p>
                          <strong className="text-stone-800">Kuota Laporan:</strong> {pkg.kuotaReportHarian}x sehari
                        </p>
                        <p>
                          <strong className="text-stone-800">Syarat Vaksin:</strong> {pkg.syaratVaksin}
                        </p>
                        <p>
                          <strong className="text-stone-800">Denda Telat:</strong>{' '}
                          <span className="font-mono-nums">{formatRupiah(pkg.dendaPerJam)}/jam</span>
                        </p>
                      </div>

                      <ul className="space-y-2 pt-2">
                        {(pkg.fasilitasList || []).map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2 text-sm text-stone-700">
                            <Check className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onStartBooking({
                          packageId: pkg.id,
                          checkinDate,
                          checkoutDate,
                        })
                      }
                      className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 transition-colors"
                    >
                      Pesan Paket {pkg.namaPaket}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 3B. GALERI FASILITAS PAWGUARD (CMS REAL-TIME) */}
      {galleryItems.length > 0 && (
        <section id="galeri" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="space-y-1.5 mb-8">
            <p className="text-xs font-semibold text-teal-800">Galeri Fasilitas</p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-stone-900 tracking-tight">
              Suasana Ruang & Fasilitas Kebersihan Kami
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {galleryItems.map((item) => (
              <article
                key={item.id}
                className="bg-white border border-stone-200 rounded-2xl overflow-hidden flex flex-col"
              >
                <div className="aspect-[4/3] bg-stone-100 overflow-hidden">
                  {item.fotoUrl ? (
                    <img
                      src={resolveAssetUrl(item.fotoUrl)}
                      alt={item.judul}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-stone-100 flex items-center justify-center text-xs text-stone-400">
                      Foto fasilitas
                    </div>
                  )}
                </div>
                <div className="p-4 space-y-1 flex-1">
                  <p className="text-[11px] font-semibold text-teal-800">{item.kategori}</p>
                  <h3 className="text-sm font-bold text-stone-900 leading-snug">{item.judul}</h3>
                  {item.deskripsi && (
                    <p className="text-xs text-stone-600 leading-relaxed pt-0.5">{item.deskripsi}</p>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 4. KALKULATOR ESTIMASI BIAYA INTERAKTIF */}
      <section id="kalkulator" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 space-y-6">
            <div>
              <p className="text-xs font-semibold text-teal-800">Kalkulator Simulasi Biaya</p>
              <h2 className="text-2xl font-extrabold text-stone-900 mt-1">
                Hitung Estimasi Biaya & Cek Kuota Kamar
              </h2>
              <p className="text-sm text-stone-600 mt-1">
                Cek total biaya menginap serta jumlah kandang kosong secara real-time sebelum login.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="calc-pet-type" className="block text-xs font-semibold text-stone-700 mb-1.5">
                  Jenis Hewan
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-stone-100 rounded-xl">
                  {(['Kucing', 'Anjing'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setCalcPetType(t)}
                      className={`py-2 text-sm font-semibold rounded-lg transition-colors ${
                        calcPetType === t ? 'bg-white text-teal-800 shadow-sm' : 'text-stone-600'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="calc-pkg" className="block text-xs font-semibold text-stone-700 mb-1.5">
                  Pilih Paket Suite
                </label>
                <select
                  id="calc-pkg"
                  value={selectedPackage?.id || ''}
                  onChange={(e) => setSelectedPkgId(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
                >
                  {activePackages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.namaPaket} — {formatRupiah(p.hargaPerMalam)}/malam
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="calc-checkin" className="block text-xs font-semibold text-stone-700 mb-1.5">
                  Tanggal Check-In (14:00 WIB)
                </label>
                <input
                  id="calc-checkin"
                  type="date"
                  value={checkinDate}
                  onChange={(e) => setCheckinDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
                />
              </div>

              <div>
                <label htmlFor="calc-checkout" className="block text-xs font-semibold text-stone-700 mb-1.5">
                  Tanggal Check-Out (12:00 WIB)
                </label>
                <input
                  id="calc-checkout"
                  type="date"
                  value={checkoutDate}
                  onChange={(e) => setCheckoutDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
                />
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-stone-700 mb-1.5">Skema Pembayaran Awal</span>
              <div className="inline-flex p-1 bg-stone-100 rounded-xl gap-1">
                {(['DP 50%', 'Lunas 100%'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPaymentMode(mode)}
                    className={`px-4 py-2 text-sm font-semibold rounded-lg transition-colors ${
                      paymentMode === mode ? 'bg-white text-teal-800 shadow-sm' : 'text-stone-600'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#FAF9F6] border border-stone-200 rounded-2xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div className="flex items-center justify-between text-sm">
                <span className="text-stone-600">Paket Terpilih</span>
                <span className="font-bold text-stone-900">
                  {selectedPackage ? `${selectedPackage.namaPaket} (${calcPetType})` : 'Belum ada paket'}
                </span>
              </div>

              {costSummary && costSummary.valid ? (
                <>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-stone-600">Durasi Menginap</span>
                    <span className="font-bold font-mono-nums text-stone-900">
                      {costSummary.totalMalam} Malam
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-stone-600">Ketersediaan Kamar Tanggal Ini</span>
                    <span
                      className={`font-bold font-mono-nums ${
                        availableCagesCount > 0 ? 'text-teal-700' : 'text-amber-700'
                      }`}
                    >
                      {availableCagesCount} Kandang Tersedia
                    </span>
                  </div>

                  {costSummary.bonusGrooming && (
                    <p className="text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
                      Gratis 1x Mandi Grooming Sehat (menginap minimal {selectedPackage?.minimalHariBonusGrooming} malam).
                    </p>
                  )}

                  <div className="pt-3 border-t border-stone-200 space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-stone-600">Total Estimasi Paket</span>
                      <span className="font-bold font-mono-nums text-stone-900">
                        {formatRupiah(costSummary.biayaPaket)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-stone-800">
                        Wajib Bayar ({paymentMode})
                      </span>
                      <span className="text-2xl font-extrabold font-mono-nums text-teal-800">
                        {formatRupiah(costSummary.nominalWajibBayar)}
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                  {costSummary?.error || 'Pilih paket dan rentang tanggal minimal 1 malam.'}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={!selectedPackage || !costSummary?.valid}
              onClick={() =>
                onStartBooking({
                  packageId: selectedPackage?.id,
                  petType: calcPetType,
                  checkinDate,
                  checkoutDate,
                })
              }
              className="w-full py-3 px-4 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2"
            >
              <Calendar className="w-4 h-4" />
              Lanjut Booking dengan Jadwal Ini
            </button>
          </div>
        </div>
      </section>

      {/* 5. LOKASI MAPS & KIRIM PESAN WHATSAPP LANGSUNG */}
      <section id="lokasi" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 bg-white border border-stone-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="p-6 border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-teal-800">Lokasi Pet Hotel</p>
                <h2 className="text-xl font-bold text-stone-900 mt-0.5">{cms.mapNamaLokasi}</h2>
                <p className="text-sm text-stone-600 mt-1 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
                  <span>{cms.mapAlamat}</span>
                </p>
              </div>
              <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0">
                <span className="text-xs font-medium text-stone-600 whitespace-nowrap">{cms.mapJamBuka}</span>
                <a
                  href={buildMapExternalUrl(cms)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Buka di Google Maps
                </a>
              </div>
            </div>
            <div className="flex-1 min-h-[300px] bg-stone-100">
              <iframe
                title={`Peta Lokasi ${cms.mapNamaLokasi}`}
                src={resolveMapEmbedUrl(cms)}
                className="w-full h-full min-h-[300px] border-0"
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-stone-200 rounded-2xl p-6 flex flex-col justify-between">
            <form onSubmit={handleSendWhatsAppInquiry} className="space-y-4">
              <div>
                <p className="text-xs font-semibold text-teal-800">Konsultasi Langsung</p>
                <h3 className="text-xl font-bold text-stone-900 mt-0.5">
                  Kirim Pesan via WhatsApp Admin
                </h3>
                <p className="text-sm text-stone-600 mt-1">
                  Tanyakan kondisi medis khusus, jadwal antar-jemput, atau kunjungan survei lokasi.
                </p>
              </div>

              <div>
                <label htmlFor="wa-name" className="block text-xs font-semibold text-stone-700 mb-1">
                  Nama Anda
                </label>
                <input
                  id="wa-name"
                  type="text"
                  value={waSenderName}
                  onChange={(e) => setWaSenderName(e.target.value)}
                  placeholder="Contoh: Nadya Putri"
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
                />
              </div>

              <div>
                <label htmlFor="wa-pet" className="block text-xs font-semibold text-stone-700 mb-1">
                  Nama & Jenis Anabul
                </label>
                <input
                  id="wa-pet"
                  type="text"
                  value={waPetDetail}
                  onChange={(e) => setWaPetDetail(e.target.value)}
                  placeholder="Contoh: Mochi (Kucing British Shorthair)"
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
                />
              </div>

              <div>
                <label htmlFor="wa-msg" className="block text-xs font-semibold text-stone-700 mb-1">
                  Pesan / Pertanyaan
                </label>
                <textarea
                  id="wa-msg"
                  rows={3}
                  value={waQuestion}
                  onChange={(e) => setWaQuestion(e.target.value)}
                  placeholder="Saya ingin tanya ketersediaan suite VIP untuk akhir pekan..."
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
                />
              </div>

              <button
                type="submit"
                className="w-full py-3 px-4 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 transition-colors inline-flex items-center justify-center gap-2"
              >
                <MessageCircle className="w-4 h-4" />
                Hubungi Admin via WhatsApp
              </button>
            </form>
          </div>
        </div>
      </section>

      {/* 6. SYARAT KETENTUAN & FAQ DINAMIS */}
      <section id="faq" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5 bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-teal-800">
              <ShieldCheck className="w-5 h-5" />
              <h2 className="text-xl font-bold text-stone-900">Syarat & Ketentuan Penitipan</h2>
            </div>
            <ul className="space-y-3 text-sm text-stone-700 leading-relaxed">
              {operational.syaratKetentuan.map((rule, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="font-mono-nums text-xs font-bold text-teal-800 mt-1">
                    {String(idx + 1).padStart(2, '0')}.
                  </span>
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-7 bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
            <h2 className="text-xl font-bold text-stone-900">Pertanyaan yang Sering Diajukan (FAQ)</h2>
            <div className="divide-y divide-stone-200">
              {operational.faqList.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div key={idx} className="py-3.5">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                      className="w-full flex items-center justify-between gap-4 text-left font-semibold text-sm sm:text-base text-stone-900 hover:text-teal-800 transition-colors"
                    >
                      <span>{item.tanya}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-stone-500 shrink-0 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="mt-2.5 text-sm text-stone-600 leading-relaxed">{item.jawab}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
