export type PetType = 'Kucing' | 'Anjing' | 'Lainnya';
export type PackageCategory = 'Semua' | 'Kucing' | 'Anjing';
export type VaccineRequirement = 'Bebas' | 'Minimal Dosis 1' | 'Wajib Vaksin Lengkap';
export type VaccineStatus = 'Lengkap' | 'Dosis Pertama' | 'Belum';
export type HealthCondition = 'Sehat' | 'Butuh Perhatian Khusus' | 'Sakit Menular';
export type PetCharacter = 'Ramah' | 'Pemalu' | 'Aktif' | 'Agresif';

export type BookingStatus =
  | 'pending_payment'
  | 'waiting_verification'
  | 'confirmed'
  | 'checked_in'
  | 'checked_out'
  | 'cancelled'
  | 'expired';

export type PaymentStage = 'DP' | 'Pelunasan' | 'Perpanjangan' | 'Denda';
export type PaymentVerifyStatus = 'pending' | 'verified' | 'rejected';

export interface UserProfile {
  uid: string;
  namaLengkap: string;
  email: string;
  fotoProfil?: string;
  noWhatsapp?: string;
  alamat?: string;
  isOnline: boolean;
  lastLoginAt?: string;
  lastActiveAt?: string;
  totalLogin: number;
  deviceInfo?: string;
  activeTabs?: Record<string, number>;
  createdAt: string;
}

export interface AdminRecord {
  uid: string;
  namaAdmin: string;
  email: string;
  role: 'admin';
  pinHash: string;
  isActive: boolean;
  failedAttempts: number;
  lockedUntil: number;
  lastLoginAt?: string;
  createdAt?: string;
}

export interface PetProfile {
  id: string;
  userId: string;
  userNama: string;
  namaHewan: string;
  jenisHewan: PetType;
  ras?: string;
  umurBulan?: number;
  beratKg?: number;
  jenisKelamin?: 'Jantan' | 'Betina';
  statusSteril?: boolean;
  statusVaksin: VaccineStatus;
  fotoVaksinUrl?: string;
  kondisiKesehatan: HealthCondition;
  catatanAlergi?: string;
  karakter: PetCharacter;
  createdAt: string;
}

export interface PackagePlan {
  id: string;
  namaPaket: string;
  kategoriHewan: PackageCategory;
  hargaPerMalam: number;
  dendaPerJam: number;
  deskripsi?: string;
  fasilitasList?: string[];
  kuotaReportHarian: number;
  syaratVaksin: VaccineRequirement;
  minimalHariBonusGrooming?: number;
  fotoUrl?: string;
  isActive: boolean;
  updatedAt?: string;
}

export interface CageUnit {
  id: string;
  kodeKandang: string;
  namaZona: string;
  packageId: string;
  namaPaket: string;
  jenisHewan: 'Kucing' | 'Anjing';
  statusFisik: 'ready' | 'maintenance';
  isActive: boolean;
  catatan?: string;
}

export interface CageSlot {
  id: string;
  cageId: string;
  bookingId: string;
  userId: string;
  tglCheckinMs: number;
  tglCheckoutMs: number;
  waktuSelesaiSterilisasiMs: number;
  statusBooking: BookingStatus;
  expiresAtMs?: number;
}

export interface BookingRecord {
  id: string;
  kodeBooking: string;
  userId: string;
  userNama?: string;
  userWhatsapp?: string;
  petId: string;
  petNama?: string;
  petJenis?: string;
  cageId: string;
  kodeKandang?: string;
  packageId: string;
  namaPaket?: string;
  hargaDealPerMalam: number;
  dendaDealPerJam: number;
  tglCheckin: string;
  tglCheckout: string;
  waktuSelesaiSterilisasi?: string;
  totalMalam: number;
  biayaPaket?: number;
  biayaTambahan?: number;
  dendaKeterlambatan?: number;
  totalTagihan: number;
  jenisPembayaran?: 'DP 50%' | 'Lunas 100%';
  nominalWajibBayar?: number;
  nominalSudahBayar?: number;
  sisaTagihan?: number;
  statusBooking: BookingStatus;
  batasWaktuBayar?: string;
  waktuCheckinAktual?: string;
  waktuCheckoutAktual?: string;
  catatanUser?: string;
  reviewRating?: number;
  reviewText?: string;
  createdAt: string;
}

export interface HandoverItem {
  namaBarang: string;
  jumlah: number;
  keterangan: string;
}

export interface BookingHandover {
  id: string;
  bookingId: string;
  kodeBooking: string;
  daftarBarang: HandoverItem[];
  fotoBarangUrl?: string;
  kondisiFisikMasuk?: string;
  dicatatOlehAdminId: string;
  dicatatOlehNama?: string;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  bookingId: string;
  kodeBooking: string;
  userId: string;
  userNama?: string;
  tahapBayar: PaymentStage;
  metodeBayar?: string;
  nominal: number;
  buktiTransferUrl?: string;
  statusVerifikasi: PaymentVerifyStatus;
  alasanPenolakan?: string;
  verifiedByAdminId?: string;
  verifiedByAdminNama?: string;
  createdAt: string;
  verifiedAt?: string;
}

export interface DailyReport {
  id: string;
  bookingId: string;
  kodeBooking: string;
  userId: string;
  petNama: string;
  kodeKandang: string;
  tanggalLaporan: string;
  sesiKe: number;
  statusMakan: 'Lahap' | 'Sedang' | 'Kurang Nafsu Makan';
  statusPupPipis: 'Normal' | 'Lembek' | 'Belum Pup/Pipis';
  catatanAktivitas?: string;
  mediaUrl?: string;
  tipeMedia?: 'image' | 'video';
  diinputOlehAdminId?: string;
  diinputOlehAdminNama?: string;
  createdAt: string;
}

export interface BankAccount {
  bank: string;
  noRekening: string;
  atasNama: string;
  isActive: boolean;
}

export interface FaqItem {
  tanya: string;
  jawab: string;
}

export interface OperationalSettings {
  jamCheckinDefault: string;
  jamCheckoutDefault: string;
  toleransiTelatMenit: number;
  jamBatasDendaHarian: string;
  jedaSterilisasiJam: number;
  batasBayarMenit: number;
  slotLockMenit: number;
  daftarRekening: BankAccount[];
  syaratKetentuan: string[];
  faqList: FaqItem[];
  seeded?: boolean;
}

export interface GalleryItem {
  id: string;
  judul: string;
  kategori: string;
  fotoUrl: string;
  deskripsi?: string;
}

export interface CmsSettings {
  headerBrand: string;
  headerCtaLabel: string;
  heroTitle: string;
  heroSubtitle: string;
  heroPromoBadge: string;
  heroImageUrl?: string;
  galeriList?: GalleryItem[];
  whatsappAdmin: string;
  footerTentang: string;
  footerCopyright: string;
  footerInstagram: string;
  mapNamaLokasi: string;
  mapAlamat: string;
  mapJamBuka: string;
  mapLat: number;
  mapLng: number;
  mapEmbedUrl: string;
}

export interface AuditLog {
  id: string;
  adminId: string;
  adminNama: string;
  aksi: 'CREATE' | 'UPDATE' | 'DELETE' | 'VERIFY' | 'LOGIN_2FA' | 'FAILED_PIN';
  modul: string;
  targetId?: string;
  ringkasanPerubahan: string;
  timestamp: string;
}
