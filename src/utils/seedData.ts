import { doc, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase-config';
import type { CageUnit, CmsSettings, OperationalSettings, PackagePlan } from '../types/pawguard';

export const DEFAULT_OPERATIONAL_SETTINGS: OperationalSettings = {
  jamCheckinDefault: '14:00',
  jamCheckoutDefault: '12:00',
  toleransiTelatMenit: 60,
  jamBatasDendaHarian: '16:00',
  jedaSterilisasiJam: 2,
  batasBayarMenit: 120,
  slotLockMenit: 15,
  daftarRekening: [
    {
      bank: 'BCA',
      noRekening: '8820194421',
      atasNama: 'PT PawGuard Pet Resort Indonesia',
      isActive: true,
    },
    {
      bank: 'Mandiri',
      noRekening: '1320088991234',
      atasNama: 'PT PawGuard Pet Resort Indonesia',
      isActive: true,
    },
    {
      bank: 'QRIS PawGuard',
      noRekening: 'ID102938475610',
      atasNama: 'PawGuard Official Pet Hotel',
      isActive: true,
    },
  ],
  syaratKetentuan: [
    'Usia minimal anabul 3 bulan dan sudah menerima minimal vaksin dosis pertama sesuai paket.',
    'Anabul wajib bebas penyakit menular (flu berat, panleukopenia, parvovirus, jamur parah).',
    'Waktu standar check-in dimulai pukul 14:00 WIB dan batas check-out pukul 12:00 WIB.',
    'Toleransi keterlambatan jemput 60 menit (hingga 13:00 WIB). Keterlambatan hingga 16:00 WIB dikenakan denda per jam; lewat 16:00 WIB dihitung tambahan 1 malam.',
    'Pembatalan H-3 sebelum check-in dana kembali 100%, H-1 kembali 50%, dan pembatalan di Hari-H DP hangus.',
    'Setiap kandang wajib melewati masa sterilisasi disinfektan selama 2 jam setelah tamu sebelumnya check-out.',
  ],
  faqList: [
    {
      tanya: 'Apakah pakan boleh membawa sendiri dari rumah?',
      jawab: 'Tentu. Untuk menjaga pencernaan anabul tetap stabil, pakan pribadi sangat dianjurkan pada semua paket dan akan dicatat pada form serah terima.',
    },
    {
      tanya: 'Bagaimana cara memantau kondisi anabul selama menginap?',
      jawab: 'Admin PawGuard mengirim kartu laporan harian (Daily Report Card) lengkap dengan foto/video, status nafsu makan, dan kondisi pup/pipis langsung ke dashboard Anda dan WhatsApp.',
    },
    {
      tanya: 'Apakah bisa memperpanjang durasi menginap mendadak?',
      jawab: 'Bisa langsung melalui tombol Ajukan Perpanjang Hari di dashboard Anda. Sistem mengecek ketersediaan kandang yang sama atau menawarkan suite alternatif yang kosong.',
    },
    {
      tanya: 'Apa perbedaan metode pembayaran DP 50% dan Lunas 100%?',
      jawab: 'Anda dapat mengunci kandang dengan DP 50% dan melunasi sisa tagihan maksimal saat serah terima check-in di lokasi.',
    },
  ],
};

export const DEFAULT_CMS_SETTINGS: CmsSettings = {
  headerBrand: 'PawGuard',
  headerCtaLabel: 'Masuk Google',
  heroTitle: 'Rumah Kedua yang Aman dan Transparan untuk Anabul Kesayangan',
  heroSubtitle:
    'Pet hotel modern dengan kamar terpisah untuk kucing dan anjing, jeda sterilisasi otomatis 2 jam antar tamu, serta laporan harian foto dan video secara real-time.',
  heroPromoBadge: 'Gratis mandi grooming sehat untuk menginap minimal 5 malam di Paket VVIP',
  heroImageUrl: '/src/assets/images/hero_pet_hotel_suite_1796693846612.jpg',
  galeriList: [
    {
      id: 'gal_lounge',
      judul: 'Lounge Resepsionis & Area Cek Kesehatan',
      kategori: 'Lobby & Sterilisasi',
      fotoUrl: '/src/assets/images/hero_pet_hotel_suite_1796693846612.jpg',
      deskripsi: 'Area penerimaan tamu yang tenang dengan prosedur pemeriksaan kondisi fisik dan vaksin.',
    },
    {
      id: 'gal_basic',
      judul: 'Sayap Kabin Basic 2 Tingkat',
      kategori: 'Kamar Basic',
      fotoUrl: '/src/assets/images/suite_basic_cabin_1796693848239.jpg',
      deskripsi: 'Kabin aluminium higienis dengan sirkulasi udara silang dan pembersihan disinfektan berkala.',
    },
    {
      id: 'gal_vip',
      judul: 'Paviliun Suite VIP Kaca Tempered',
      kategori: 'Kamar VIP',
      fotoUrl: '/src/assets/images/suite_vip_glass_1796693846876.jpg',
      deskripsi: 'Ruang kaca semi-privat ber-AC dengan rak panjat aktif serta pencahayaan alami.',
    },
    {
      id: 'gal_vvip',
      judul: 'Suite VVIP Royal Privat',
      kategori: 'Kamar VVIP',
      fotoUrl: '/src/assets/images/suite_vvip_royal_1796693846898.jpg',
      deskripsi: 'Suite privat paling luas lengkap dengan sofa empuk, kamera pantau, dan layanan grooming.',
    },
  ],
  whatsappAdmin: '6281234567890',
  footerTentang:
    'PawGuard menghadirkan standar penginapan hewan peliharaan yang higienis, terpantau secara real-time, dan penuh kasih sayang.',
  footerCopyright: '© 2026 PawGuard Pet Hotel & Care. Seluruh hak cipta dilindungi.',
  footerInstagram: '@pawguard.pethotel',
  mapNamaLokasi: 'PawGuard Pet Hotel Flagship Kemang',
  mapAlamat: 'Jl. Kemang Timur No. 48, Jakarta Selatan 12730',
  mapJamBuka: 'Setiap Hari · 08:00 – 20:00 WIB',
  mapLat: -6.2654,
  mapLng: 106.8178,
  mapEmbedUrl: 'https://maps.google.com/maps?q=-6.2654,106.8178&z=15&output=embed',
};

export const INITIAL_PACKAGES: PackagePlan[] = [
  {
    id: 'pkg_basic',
    namaPaket: 'Basic',
    kategoriHewan: 'Semua',
    hargaPerMalam: 85000,
    dendaPerJam: 15000,
    deskripsi: 'Kabin aluminium 2 tingkat yang higienis dengan ventilasi silang dan pemantauan harian.',
    fasilitasList: [
      'Kabin aluminium & kayu 2 tingkat bersih',
      '1x sesi bermain harian (15 menit)',
      '1x Daily Report Card foto per hari',
      'Bawa pakan pribadi (dicatat saat handover)',
      'Sterilisasi disinfektan 2 jam pasca check-out',
    ],
    kuotaReportHarian: 1,
    syaratVaksin: 'Minimal Dosis 1',
    minimalHariBonusGrooming: 0,
    fotoUrl: '/src/assets/images/suite_basic_cabin_1796693848239.jpg',
    isActive: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'pkg_vip',
    namaPaket: 'VIP',
    kategoriHewan: 'Semua',
    hargaPerMalam: 145000,
    dendaPerJam: 25000,
    deskripsi: 'Kamar kaca tempered semi-privat dengan rak panjat dan laporan foto serta video pendek.',
    fasilitasList: [
      'Kamar kaca tempered semi-privat ber-AC',
      '2x sesi bermain interaktif (30 menit)',
      '2x Daily Report Card (foto + video pendek)',
      'Pilihan dry food standar atau pakan pribadi',
      'Gratis sisir bulu harian',
    ],
    kuotaReportHarian: 2,
    syaratVaksin: 'Wajib Vaksin Lengkap',
    minimalHariBonusGrooming: 0,
    fotoUrl: '/src/assets/images/suite_vip_glass_1796693846876.jpg',
    isActive: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'pkg_vvip',
    namaPaket: 'VVIP',
    kategoriHewan: 'Semua',
    hargaPerMalam: 225000,
    dendaPerJam: 35000,
    deskripsi: 'Ruangan privat luas dengan sofa nyaman, pakan premium, dan update intensif 3 sesi sehari.',
    fasilitasList: [
      'Suite privat luas full AC & kamera pantau',
      '3x sesi bermain privat (45 menit)',
      '3x Daily Report Card foto & video prioritas',
      'Bebas pilih pakan premium dry & wet food',
      'Gratis grooming sehat untuk minimal 5 malam',
    ],
    kuotaReportHarian: 3,
    syaratVaksin: 'Wajib Vaksin Lengkap',
    minimalHariBonusGrooming: 5,
    fotoUrl: '/src/assets/images/suite_vvip_royal_1796693846898.jpg',
    isActive: true,
    updatedAt: new Date().toISOString(),
  },
];

export const INITIAL_CAGES: CageUnit[] = [
  { id: 'cage_bs_k1', kodeKandang: 'BSC-K01', namaZona: 'Sayap Basic Kucing', packageId: 'pkg_basic', namaPaket: 'Basic', jenisHewan: 'Kucing', statusFisik: 'ready', isActive: true, catatan: 'Kabin tingkat atas' },
  { id: 'cage_bs_k2', kodeKandang: 'BSC-K02', namaZona: 'Sayap Basic Kucing', packageId: 'pkg_basic', namaPaket: 'Basic', jenisHewan: 'Kucing', statusFisik: 'ready', isActive: true, catatan: 'Kabin tingkat bawah' },
  { id: 'cage_bs_a1', kodeKandang: 'BSC-A01', namaZona: 'Sayap Basic Anjing', packageId: 'pkg_basic', namaPaket: 'Basic', jenisHewan: 'Anjing', statusFisik: 'ready', isActive: true, catatan: 'Zona anjing kecil/sedang' },
  { id: 'cage_vp_k1', kodeKandang: 'VIP-K01', namaZona: 'Paviliun VIP Kucing', packageId: 'pkg_vip', namaPaket: 'VIP', jenisHewan: 'Kucing', statusFisik: 'ready', isActive: true, catatan: 'Dilengkapi rak panjat' },
  { id: 'cage_vp_k2', kodeKandang: 'VIP-K02', namaZona: 'Paviliun VIP Kucing', packageId: 'pkg_vip', namaPaket: 'VIP', jenisHewan: 'Kucing', statusFisik: 'ready', isActive: true, catatan: 'Dekat jendela taman' },
  { id: 'cage_vp_a1', kodeKandang: 'VIP-A01', namaZona: 'Paviliun VIP Anjing', packageId: 'pkg_vip', namaPaket: 'VIP', jenisHewan: 'Anjing', statusFisik: 'ready', isActive: true, catatan: 'Kamar kaca tempered' },
  { id: 'cage_vv_k1', kodeKandang: 'VVIP-K01', namaZona: 'Suite VVIP Kucing', packageId: 'pkg_vvip', namaPaket: 'VVIP', jenisHewan: 'Kucing', statusFisik: 'ready', isActive: true, catatan: 'Suite privat full AC' },
  { id: 'cage_vv_a1', kodeKandang: 'VVIP-A01', namaZona: 'Suite VVIP Anjing', packageId: 'pkg_vvip', namaPaket: 'VVIP', jenisHewan: 'Anjing', statusFisik: 'ready', isActive: true, catatan: 'Suite privat dengan sofa boucle' },
];

export async function seedInitialMasterDataToFirestore(): Promise<void> {
  if (!db) throw new Error('Firestore belum diinisialisasi.');
  const batch = writeBatch(db);

  try {
    batch.set(doc(db, 'settings', 'operational'), {
      ...DEFAULT_OPERATIONAL_SETTINGS,
      seeded: true,
    });
    batch.set(doc(db, 'settings', 'cms'), DEFAULT_CMS_SETTINGS);

    for (const pkg of INITIAL_PACKAGES) {
      batch.set(doc(db, 'packages', pkg.id), pkg);
    }
    for (const cage of INITIAL_CAGES) {
      batch.set(doc(db, 'cages', cage.id), cage);
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/packages/cages');
  }
}
