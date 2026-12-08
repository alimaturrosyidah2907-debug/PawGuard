import { useEffect, useState } from 'react';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { Camera, Edit3, ExternalLink, MapPin, Plus, Save, Trash2, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType, uploadMediaFile } from '../firebase-config';
import type {
  AdminRecord,
  AuditLog,
  CageUnit,
  CmsSettings,
  GalleryItem,
  OperationalSettings,
  PackageCategory,
  PackagePlan,
  VaccineRequirement,
} from '../types/pawguard';
import { sha256Hex } from '../utils/crypto';
import {
  formatRupiah,
  parseGoogleMapsInput,
  resolveAssetUrl,
  resolveMapEmbedUrl,
} from '../utils/pawguardLogic';
import { DEFAULT_CMS_SETTINGS } from '../utils/seedData';
import { useToast } from './ToastProvider';

interface MasterProps {
  section: 'master' | 'cms' | 'audit';
  admin: AdminRecord;
  packages: PackagePlan[];
  cages: CageUnit[];
  adminsList: AdminRecord[];
  operational: OperationalSettings;
  cms: CmsSettings;
  auditLogs: AuditLog[];
  onWriteAudit: (aksi: AuditLog['aksi'], modul: string, targetId: string, ringkasan: string) => Promise<void>;
}

export function AdminMasterCmsPanel({
  section,
  packages,
  cages,
  adminsList,
  operational,
  cms,
  auditLogs,
  onWriteAudit,
}: MasterProps) {
  const { showToast, confirmAction } = useToast();

  // Package Form State
  const [pkgId, setPkgId] = useState('');
  const [pkgName, setPkgName] = useState('');
  const [pkgCat, setPkgCat] = useState<PackageCategory>('Semua');
  const [pkgPrice, setPkgPrice] = useState(100000);
  const [pkgFine, setPkgFine] = useState(20000);
  const [pkgDesc, setPkgDesc] = useState('');
  const [pkgFeatures, setPkgFeatures] = useState('');
  const [pkgQuota, setPkgQuota] = useState(1);
  const [pkgVax, setPkgVax] = useState<VaccineRequirement>('Minimal Dosis 1');
  const [pkgBonusDays, setPkgBonusDays] = useState(0);
  const [pkgFotoUrl, setPkgFotoUrl] = useState('');
  const [pkgUploading, setPkgUploading] = useState(false);

  // Cage Form State
  const [cageId, setCageId] = useState('');
  const [cageCode, setCageCode] = useState('');
  const [cageZone, setCageZone] = useState('');
  const [cagePkgId, setCagePkgId] = useState(packages[0]?.id || '');
  const [cagePetType, setCagePetType] = useState<'Kucing' | 'Anjing'>('Kucing');
  const [cageStatus, setCageStatus] = useState<'ready' | 'maintenance'>('ready');
  const [cageNotes, setCageNotes] = useState('');

  // Admin Account CRUD
  const [newAdmUid, setNewAdmUid] = useState('');
  const [newAdmName, setNewAdmName] = useState('');
  const [newAdmEmail, setNewAdmEmail] = useState('');
  const [newAdmPin, setNewAdmPin] = useState('');

  // CMS & Operational Local Editors
  const [cmsDraft, setCmsDraft] = useState<CmsSettings>(cms);
  const [opDraft, setOpDraft] = useState<OperationalSettings>(operational);
  const [heroUploading, setHeroUploading] = useState(false);
  const [mapLinkInput, setMapLinkInput] = useState('');
  const [mapDetectInfo, setMapDetectInfo] = useState<{
    ok: boolean;
    isShortLink?: boolean;
    externalUrl?: string;
    message: string;
  } | null>(null);

  // Gallery CRUD State
  const [galEditId, setGalEditId] = useState('');
  const [galJudul, setGalJudul] = useState('');
  const [galKategori, setGalKategori] = useState('');
  const [galFotoUrl, setGalFotoUrl] = useState('');
  const [galDeskripsi, setGalDeskripsi] = useState('');
  const [galUploading, setGalUploading] = useState(false);

  const [newTermText, setNewTermText] = useState('');
  const [newFaqQ, setNewFaqQ] = useState('');
  const [newFaqA, setNewFaqA] = useState('');
  const [newBankName, setNewBankName] = useState('');
  const [newBankNo, setNewBankNo] = useState('');
  const [newBankHolder, setNewBankHolder] = useState('');

  // Audit Filter
  const [auditFilterModul, setAuditFilterModul] = useState('ALL');

  useEffect(() => {
    setCmsDraft(cms);
  }, [cms]);

  useEffect(() => {
    setOpDraft(operational);
  }, [operational]);

  const handleSavePackage = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = pkgId || `pkg_${Date.now()}`;
    const payload: PackagePlan = {
      id,
      namaPaket: pkgName.trim(),
      kategoriHewan: pkgCat,
      hargaPerMalam: Number(pkgPrice),
      dendaPerJam: Number(pkgFine),
      deskripsi: pkgDesc.trim(),
      fasilitasList: pkgFeatures
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      kuotaReportHarian: Number(pkgQuota),
      syaratVaksin: pkgVax,
      minimalHariBonusGrooming: Number(pkgBonusDays),
      ...(pkgFotoUrl.trim() ? { fotoUrl: pkgFotoUrl.trim() } : {}),
      isActive: true,
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'packages', id), payload);
      await onWriteAudit(pkgId ? 'UPDATE' : 'CREATE', 'Paket', id, `Simpan paket ${payload.namaPaket} (${formatRupiah(payload.hargaPerMalam)})`);
      showToast(`Paket ${payload.namaPaket} disimpan.`, 'success');
      setPkgId('');
      setPkgName('');
      setPkgDesc('');
      setPkgFeatures('');
      setPkgFotoUrl('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `packages/${id}`);
    }
  };

  const handleArchivePackage = async (pkg: PackagePlan) => {
    const ok = await confirmAction({
      title: `${pkg.isActive ? 'Nonaktifkan' : 'Aktifkan'} Paket ${pkg.namaPaket}?`,
      description: 'Soft-delete menjaga riwayat transaksi lama tetap utuh tanpa menghapus data master.',
      confirmLabel: pkg.isActive ? 'Nonaktifkan' : 'Aktifkan',
      danger: pkg.isActive,
    });
    if (!ok) return;
    await updateDoc(doc(db, 'packages', pkg.id), {
      isActive: !pkg.isActive,
      updatedAt: new Date().toISOString(),
    });
    await onWriteAudit('UPDATE', 'Paket', pkg.id, `${pkg.isActive ? 'Nonaktifkan' : 'Aktifkan'} paket ${pkg.namaPaket}`);
    showToast(`Status paket ${pkg.namaPaket} diperbarui.`, 'info');
  };

  const handleSaveCage = async (e: React.FormEvent) => {
    e.preventDefault();
    const pkg = packages.find((p) => p.id === cagePkgId) || packages[0];
    if (!pkg) {
      showToast('Buat paket terlebih dahulu sebelum menambah kandang.', 'error');
      return;
    }
    const id = cageId || `cage_${Date.now()}`;
    const payload: CageUnit = {
      id,
      kodeKandang: cageCode.trim(),
      namaZona: cageZone.trim(),
      packageId: pkg.id,
      namaPaket: pkg.namaPaket,
      jenisHewan: cagePetType,
      statusFisik: cageStatus,
      isActive: true,
      catatan: cageNotes.trim(),
    };
    await setDoc(doc(db, 'cages', id), payload);
    await onWriteAudit(cageId ? 'UPDATE' : 'CREATE', 'Kandang', id, `Simpan kandang ${payload.kodeKandang} (${payload.namaPaket})`);
    showToast(`Kandang ${payload.kodeKandang} disimpan.`, 'success');
    setCageId('');
    setCageCode('');
    setCageZone('');
    setCageNotes('');
  };

  const handleSaveAdminAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(newAdmPin)) {
      showToast('PIN Admin wajib tepat 6 digit angka.', 'error');
      return;
    }
    const pinHash = await sha256Hex(newAdmPin);
    const uid = newAdmUid.trim();
    const record: AdminRecord = {
      uid,
      namaAdmin: newAdmName.trim(),
      email: newAdmEmail.trim(),
      role: 'admin',
      pinHash,
      isActive: true,
      failedAttempts: 0,
      lockedUntil: 0,
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'admins', uid), record);
    await onWriteAudit('CREATE', 'Akun Admin', uid, `Daftarkan/perbarui akun Admin ${record.namaAdmin}`);
    showToast(`Akun Admin ${record.namaAdmin} disimpan.`, 'success');
    setNewAdmUid('');
    setNewAdmName('');
    setNewAdmEmail('');
    setNewAdmPin('');
  };

  const applyGoogleMapsDetection = (rawText: string) => {
    setMapLinkInput(rawText);
    const trimmed = rawText.trim();
    if (!trimmed) {
      setMapDetectInfo(null);
      return;
    }
    const parsed = parseGoogleMapsInput(trimmed);
    if (parsed.valid && parsed.embedUrl) {
      setCmsDraft((prev) => ({
        ...prev,
        mapEmbedUrl: parsed.embedUrl!,
        ...(parsed.lat !== undefined ? { mapLat: parsed.lat } : {}),
        ...(parsed.lng !== undefined ? { mapLng: parsed.lng } : {}),
        ...(parsed.placeName ? { mapNamaLokasi: parsed.placeName } : {}),
        ...(parsed.address ? { mapAlamat: parsed.address } : {}),
      }));
      setMapDetectInfo({
        ok: true,
        externalUrl: parsed.externalUrl,
        message: parsed.message || 'Lokasi Google Maps berhasil dideteksi.',
      });
    } else if (parsed.isShortLink) {
      setMapDetectInfo({
        ok: false,
        isShortLink: true,
        externalUrl: parsed.externalUrl,
        message: parsed.message || 'Link pendek Google Maps terdeteksi.',
      });
    } else {
      setMapDetectInfo({
        ok: false,
        message: parsed.message || 'Format link belum dikenali.',
      });
    }
  };

  const handleSaveCms = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedEmbed = resolveMapEmbedUrl(cmsDraft);
    const payload: CmsSettings = {
      ...cmsDraft,
      mapEmbedUrl: normalizedEmbed || cmsDraft.mapEmbedUrl,
    };
    setCmsDraft(payload);
    await setDoc(doc(db, 'settings', 'cms'), payload);
    await onWriteAudit('UPDATE', 'CMS Landing & Maps', 'cms', 'Memperbarui header, hero, footer, WhatsApp, dan lokasi peta.');
    showToast('Pengaturan CMS & Peta Lokasi berhasil diterbitkan secara real-time!', 'success');
  };

  const handleSaveOperational = async (e: React.FormEvent) => {
    e.preventDefault();
    await setDoc(doc(db, 'settings', 'operational'), { ...opDraft, seeded: true });
    await onWriteAudit('UPDATE', 'Aturan Operasional', 'operational', 'Memperbarui jam operasional, denda, rekening, syarat, dan FAQ.');
    showToast('Aturan Operasional & Rekening berhasil disimpan!', 'success');
  };

  if (section === 'master') {
    return (
      <div className="space-y-8">
        {/* PACKAGES CRUD */}
        <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-5">
          <h2 className="text-lg font-bold text-stone-900">Kelola Pricelist & Paket Penitipan</h2>
          <form onSubmit={handleSavePackage} className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FAF9F6] p-4 rounded-xl border border-stone-200">
            <input
              type="text"
              required
              placeholder="Nama Paket (mis. Basic / VIP)"
              value={pkgName}
              onChange={(e) => setPkgName(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <select
              value={pkgCat}
              onChange={(e) => setPkgCat(e.target.value as PackageCategory)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            >
              <option value="Semua">Semua Hewan</option>
              <option value="Kucing">Khusus Kucing</option>
              <option value="Anjing">Khusus Anjing</option>
            </select>
            <input
              type="number"
              required
              placeholder="Harga / Malam"
              value={pkgPrice}
              onChange={(e) => setPkgPrice(Number(e.target.value))}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <input
              type="number"
              required
              placeholder="Denda Telat / Jam"
              value={pkgFine}
              onChange={(e) => setPkgFine(Number(e.target.value))}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <input
              type="number"
              min={1}
              max={10}
              required
              placeholder="Kuota Report Harian"
              value={pkgQuota}
              onChange={(e) => setPkgQuota(Number(e.target.value))}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <select
              value={pkgVax}
              onChange={(e) => setPkgVax(e.target.value as VaccineRequirement)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            >
              <option value="Bebas">Syarat Vaksin: Bebas</option>
              <option value="Minimal Dosis 1">Syarat Vaksin: Minimal Dosis 1</option>
              <option value="Wajib Vaksin Lengkap">Syarat Vaksin: Wajib Vaksin Lengkap</option>
            </select>
            <input
              type="number"
              min={0}
              placeholder="Min. Hari Bonus Grooming (0=tidak ada)"
              value={pkgBonusDays}
              onChange={(e) => setPkgBonusDays(Number(e.target.value))}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Deskripsi Singkat"
              value={pkgDesc}
              onChange={(e) => setPkgDesc(e.target.value)}
              className="sm:col-span-2 px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <textarea
              rows={2}
              placeholder="Daftar fasilitas (pisahkan dengan baris baru)"
              value={pkgFeatures}
              onChange={(e) => setPkgFeatures(e.target.value)}
              className="sm:col-span-3 px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <div className="sm:col-span-3 bg-white border border-stone-200 rounded-xl p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-stone-700">Foto Kamar Paket (Tampil di Katalog Landing Page)</span>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-stone-100 hover:bg-stone-200 rounded-lg cursor-pointer">
                  <Camera className="w-3.5 h-3.5 text-teal-700" />
                  {pkgUploading ? 'Mengunggah...' : 'Unggah Foto Kamar'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setPkgUploading(true);
                      try {
                        const res = await uploadMediaFile(file, 'packages');
                        setPkgFotoUrl(res.url);
                        showToast('Foto paket siap disimpan.', 'success');
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Gagal unggah foto paket.', 'error');
                      } finally {
                        setPkgUploading(false);
                      }
                    }}
                  />
                </label>
              </div>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <input
                  type="text"
                  placeholder="Atau tempel URL foto kamar (https://...)"
                  value={pkgFotoUrl}
                  onChange={(e) => setPkgFotoUrl(e.target.value)}
                  className="flex-1 w-full px-3 py-2 text-xs border border-stone-300 rounded-lg font-mono"
                />
                {pkgFotoUrl && (
                  <div className="flex items-center gap-2 shrink-0">
                    <img src={resolveAssetUrl(pkgFotoUrl)} alt="Preview paket" className="w-16 h-12 rounded-lg object-cover border border-stone-200" />
                    <button
                      type="button"
                      onClick={() => setPkgFotoUrl('')}
                      aria-label="Hapus foto paket"
                      className="p-1.5 text-stone-500 hover:text-red-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="sm:col-span-3 flex gap-2">
              <button type="submit" disabled={pkgUploading} className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center gap-1.5 disabled:opacity-50">
                <Plus className="w-4 h-4" />
                {pkgId ? 'Simpan Perubahan Paket' : 'Tambah Paket Baru'}
              </button>
              {pkgId && (
                <button type="button" onClick={() => { setPkgId(''); setPkgName(''); setPkgDesc(''); setPkgFeatures(''); setPkgFotoUrl(''); }} className="px-3 py-2 text-xs bg-stone-200 rounded-lg">
                  Batal Edit
                </button>
              )}
            </div>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-stone-500 border-b border-stone-200">
                <tr>
                  <th className="py-2.5 pr-4">Paket</th>
                  <th className="py-2.5 pr-4">Tarif/Malam</th>
                  <th className="py-2.5 pr-4">Denda/Jam</th>
                  <th className="py-2.5 pr-4">Kuota Report</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {packages.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 pr-4 font-semibold text-stone-900">{p.namaPaket} ({p.kategoriHewan})</td>
                    <td className="py-3 pr-4 font-mono-nums">{formatRupiah(p.hargaPerMalam)}</td>
                    <td className="py-3 pr-4 font-mono-nums">{formatRupiah(p.dendaPerJam)}</td>
                    <td className="py-3 pr-4 font-mono-nums">{p.kuotaReportHarian}x/hari</td>
                    <td className="py-3 pr-4 text-xs">{p.isActive ? 'Aktif' : 'Diarsipkan'}</td>
                    <td className="py-3 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPkgId(p.id);
                          setPkgName(p.namaPaket);
                          setPkgCat(p.kategoriHewan);
                          setPkgPrice(p.hargaPerMalam);
                          setPkgFine(p.dendaPerJam);
                          setPkgDesc(p.deskripsi || '');
                          setPkgFeatures((p.fasilitasList || []).join('\n'));
                          setPkgQuota(p.kuotaReportHarian);
                          setPkgVax(p.syaratVaksin);
                          setPkgBonusDays(p.minimalHariBonusGrooming || 0);
                          setPkgFotoUrl(p.fotoUrl || '');
                        }}
                        className="text-xs font-semibold text-teal-700 hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleArchivePackage(p)}
                        className="text-xs font-semibold text-amber-700 hover:underline"
                      >
                        {p.isActive ? 'Arsipkan' : 'Aktifkan'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* CAGES CRUD */}
        <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-5">
          <h2 className="text-lg font-bold text-stone-900">Kelola Unit Kandang & Zona</h2>
          <form onSubmit={handleSaveCage} className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FAF9F6] p-4 rounded-xl border border-stone-200">
            <input
              type="text"
              required
              placeholder="Kode Kandang (mis. VIP-K03)"
              value={cageCode}
              onChange={(e) => setCageCode(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Nama Zona (mis. Paviliun VIP Kucing)"
              value={cageZone}
              onChange={(e) => setCageZone(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <select
              value={cagePkgId}
              onChange={(e) => setCagePkgId(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            >
              {packages.filter((p) => p.isActive).map((p) => (
                <option key={p.id} value={p.id}>{p.namaPaket}</option>
              ))}
            </select>
            <select
              value={cagePetType}
              onChange={(e) => setCagePetType(e.target.value as 'Kucing' | 'Anjing')}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            >
              <option value="Kucing">Zona Kucing</option>
              <option value="Anjing">Zona Anjing</option>
            </select>
            <select
              value={cageStatus}
              onChange={(e) => setCageStatus(e.target.value as 'ready' | 'maintenance')}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            >
              <option value="ready">Ready</option>
              <option value="maintenance">Maintenance</option>
            </select>
            <input
              type="text"
              placeholder="Catatan kandang"
              value={cageNotes}
              onChange={(e) => setCageNotes(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <button type="submit" className="sm:col-span-3 w-fit px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800">
              {cageId ? 'Simpan Perubahan Kandang' : 'Tambah Kandang Baru'}
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {cages.map((c) => (
              <div key={c.id} className="p-3.5 border border-stone-200 rounded-xl flex items-start justify-between gap-2 text-xs">
                <div>
                  <p className="font-bold font-mono-nums text-stone-900">{c.kodeKandang}</p>
                  <p className="text-stone-500">{c.namaPaket} · {c.jenisHewan}</p>
                  <p className="text-stone-600 mt-1">{c.isActive ? c.statusFisik : 'Diarsipkan'}</p>
                </div>
                <div className="flex flex-col gap-1 items-end">
                  <button
                    type="button"
                    onClick={() => {
                      setCageId(c.id);
                      setCageCode(c.kodeKandang);
                      setCageZone(c.namaZona);
                      setCagePkgId(c.packageId);
                      setCagePetType(c.jenisHewan);
                      setCageStatus(c.statusFisik);
                      setCageNotes(c.catatan || '');
                    }}
                    className="text-teal-700 font-semibold hover:underline"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateDoc(doc(db, 'cages', c.id), { isActive: !c.isActive });
                      await onWriteAudit('UPDATE', 'Kandang', c.id, `${c.isActive ? 'Arsipkan' : 'Aktifkan'} kandang ${c.kodeKandang}`);
                      showToast(`Kandang ${c.kodeKandang} diperbarui.`, 'info');
                    }}
                    className="text-amber-700 font-semibold hover:underline"
                  >
                    {c.isActive ? 'Arsip' : 'Aktifkan'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ADMINS 2FA CRUD */}
        <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-5">
          <h2 className="text-lg font-bold text-stone-900">Kelola Akun Admin & PIN 2FA (SHA-256)</h2>
          <form onSubmit={handleSaveAdminAccount} className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-[#FAF9F6] p-4 rounded-xl border border-stone-200">
            <input
              type="text"
              required
              placeholder="Firebase Auth UID"
              value={newAdmUid}
              onChange={(e) => setNewAdmUid(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg font-mono"
            />
            <input
              type="text"
              required
              placeholder="Nama Admin"
              value={newAdmName}
              onChange={(e) => setNewAdmName(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <input
              type="email"
              required
              placeholder="Email Admin"
              value={newAdmEmail}
              onChange={(e) => setNewAdmEmail(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              placeholder="PIN 6 Digit Baru"
              value={newAdmPin}
              onChange={(e) => setNewAdmPin(e.target.value.replace(/\D/g, ''))}
              className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg font-mono-nums"
            />
            <button type="submit" className="sm:col-span-4 w-fit px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800">
              Simpan / Reset PIN Akun Admin
            </button>
          </form>

          <div className="divide-y divide-stone-100 text-sm">
            {adminsList.map((a) => (
              <div key={a.uid} className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-stone-900">{a.namaAdmin}</p>
                  <p className="text-xs text-stone-500 font-mono">{a.email} · UID: {a.uid}</p>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span>{a.isActive ? 'Aktif' : 'Nonaktif'}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateDoc(doc(db, 'admins', a.uid), { isActive: !a.isActive, lockedUntil: 0, failedAttempts: 0 });
                      await onWriteAudit('UPDATE', 'Akun Admin', a.uid, `${a.isActive ? 'Nonaktifkan' : 'Aktifkan'} admin ${a.namaAdmin}`);
                      showToast(`Status ${a.namaAdmin} diperbarui.`, 'info');
                    }}
                    className="font-semibold text-amber-700 hover:underline"
                  >
                    {a.isActive ? 'Nonaktifkan' : 'Aktifkan & Buka Kunci'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (section === 'cms') {
    return (
      <div className="space-y-8">
        {/* CMS LANDING, HEADER, FOOTER & MAPS */}
        <form onSubmit={handleSaveCms} className="bg-white border border-stone-200 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-stone-900">CMS Landing Page, Header, Footer & Peta Lokasi</h2>
              <p className="text-xs text-stone-500">Perubahan langsung tampil secara real-time di halaman publik.</p>
            </div>
            <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 inline-flex items-center gap-1.5">
              <Save className="w-4 h-4" />
              Simpan CMS & Maps
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Judul Brand Header</label>
              <input type="text" value={cmsDraft.headerBrand} onChange={(e) => setCmsDraft({ ...cmsDraft, headerBrand: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Label Tombol Login Header</label>
              <input type="text" value={cmsDraft.headerCtaLabel} onChange={(e) => setCmsDraft({ ...cmsDraft, headerCtaLabel: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-stone-700 mb-1">Headline Utama Hero</label>
              <input type="text" value={cmsDraft.heroTitle} onChange={(e) => setCmsDraft({ ...cmsDraft, heroTitle: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-stone-700 mb-1">Subjudul Hero</label>
              <textarea rows={2} value={cmsDraft.heroSubtitle} onChange={(e) => setCmsDraft({ ...cmsDraft, heroSubtitle: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Teks Promo Hero</label>
              <input type="text" value={cmsDraft.heroPromoBadge} onChange={(e) => setCmsDraft({ ...cmsDraft, heroPromoBadge: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Nomor WhatsApp Admin Resmi</label>
              <input type="text" value={cmsDraft.whatsappAdmin} onChange={(e) => setCmsDraft({ ...cmsDraft, whatsappAdmin: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums" />
            </div>

            {/* HERO IMAGE CRUD */}
            <div className="sm:col-span-2 pt-3 border-t border-stone-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-stone-900">Foto Utama Banner Hero</h3>
                  <p className="text-xs text-stone-500">Unggah foto baru atau tempel URL gambar untuk mengganti foto utama di halaman depan.</p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-stone-100 hover:bg-stone-200 rounded-lg cursor-pointer">
                    <Camera className="w-3.5 h-3.5 text-teal-700" />
                    {heroUploading ? 'Mengunggah...' : 'Unggah Foto Hero'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setHeroUploading(true);
                        try {
                          const res = await uploadMediaFile(file, 'cms_hero');
                          setCmsDraft({ ...cmsDraft, heroImageUrl: res.url });
                          showToast('Foto Hero siap disimpan. Klik "Simpan CMS & Maps" untuk menerbitkan.', 'success');
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : 'Gagal unggah foto hero.', 'error');
                        } finally {
                          setHeroUploading(false);
                        }
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setCmsDraft({ ...cmsDraft, heroImageUrl: DEFAULT_CMS_SETTINGS.heroImageUrl })}
                    className="px-3 py-1.5 text-xs font-semibold bg-stone-100 hover:bg-stone-200 rounded-lg text-stone-700"
                  >
                    Reset Default
                  </button>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <input
                  type="text"
                  placeholder="URL Gambar Hero (https://...)"
                  value={cmsDraft.heroImageUrl || ''}
                  onChange={(e) => setCmsDraft({ ...cmsDraft, heroImageUrl: e.target.value })}
                  className="flex-1 w-full px-3 py-2 text-xs border border-stone-300 rounded-xl font-mono"
                />
                {cmsDraft.heroImageUrl && (
                  <img
                    src={resolveAssetUrl(cmsDraft.heroImageUrl)}
                    alt="Preview Hero"
                    className="w-24 h-16 rounded-xl object-cover border border-stone-200 shrink-0"
                  />
                )}
              </div>
            </div>

            <div className="sm:col-span-2 pt-3 border-t border-stone-200 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-stone-900">Pengaturan Lokasi Maps</h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  Tempel langsung link tempat Google Maps, kode embed &lt;iframe&gt;, koordinat (lat, lng), atau nama alamat — nama tempat, alamat, koordinat, dan peta embed akan terdeteksi otomatis.
                </p>
              </div>

              <div className="bg-[#FAF9F6] border border-stone-200 rounded-xl p-3.5 space-y-2.5">
                <label className="block text-xs font-semibold text-teal-800 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" />
                  Tempel Link Google Maps / Tempat / Koordinat
                </label>
                <input
                  type="text"
                  placeholder="Contoh: https://www.google.com/maps/place/PawGuard+Tuban/@-6.897,112.064,15z/..."
                  value={mapLinkInput}
                  onChange={(e) => applyGoogleMapsDetection(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-teal-700"
                />
                {mapDetectInfo && (
                  <div
                    className={`rounded-lg px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      mapDetectInfo.ok
                        ? 'bg-teal-50 border border-teal-200 text-teal-900'
                        : 'bg-amber-50 border border-amber-200 text-amber-900'
                    }`}
                  >
                    <span>{mapDetectInfo.message}</span>
                    {mapDetectInfo.isShortLink && mapDetectInfo.externalUrl && (
                      <a
                        href={mapDetectInfo.externalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-700 text-white rounded-md font-semibold shrink-0 hover:bg-amber-800"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Buka Link
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">Nama Lokasi</label>
                  <input type="text" placeholder="Nama Lokasi" value={cmsDraft.mapNamaLokasi} onChange={(e) => setCmsDraft({ ...cmsDraft, mapNamaLokasi: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">Jam Buka</label>
                  <input type="text" placeholder="Jam Buka" value={cmsDraft.mapJamBuka} onChange={(e) => setCmsDraft({ ...cmsDraft, mapJamBuka: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">Alamat Lengkap</label>
                  <input type="text" placeholder="Alamat Lengkap" value={cmsDraft.mapAlamat} onChange={(e) => setCmsDraft({ ...cmsDraft, mapAlamat: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">Latitude</label>
                  <input
                    type="number"
                    step="any"
                    placeholder="Latitude"
                    value={cmsDraft.mapLat}
                    onChange={(e) => {
                      const lat = Number(e.target.value);
                      setCmsDraft({
                        ...cmsDraft,
                        mapLat: lat,
                        mapEmbedUrl: `https://maps.google.com/maps?q=${lat},${cmsDraft.mapLng}&z=15&output=embed`,
                      });
                    }}
                    className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">Longitude</label>
                  <input
                    type="number"
                    step="any"
                    placeholder="Longitude"
                    value={cmsDraft.mapLng}
                    onChange={(e) => {
                      const lng = Number(e.target.value);
                      setCmsDraft({
                        ...cmsDraft,
                        mapLng: lng,
                        mapEmbedUrl: `https://maps.google.com/maps?q=${cmsDraft.mapLat},${lng}&z=15&output=embed`,
                      });
                    }}
                    className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">URL Embed Google Maps (Otomatis Dikonversi)</label>
                  <input
                    type="text"
                    placeholder="URL Embed Google Maps"
                    value={cmsDraft.mapEmbedUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      const parsed = parseGoogleMapsInput(val);
                      if (parsed.valid && parsed.embedUrl && (val.includes('/maps/place/') || val.includes('<iframe') || !val.startsWith('http'))) {
                        applyGoogleMapsDetection(val);
                      } else {
                        setCmsDraft({ ...cmsDraft, mapEmbedUrl: val });
                      }
                    }}
                    className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono text-xs"
                  />
                </div>
              </div>

              {resolveMapEmbedUrl(cmsDraft) && (
                <div className="rounded-xl overflow-hidden border border-stone-200 bg-stone-100">
                  <div className="px-3 py-1.5 bg-stone-50 border-b border-stone-200 text-[11px] font-semibold text-stone-600">
                    Pratinjau Peta ({cmsDraft.mapNamaLokasi || 'Lokasi'})
                  </div>
                  <iframe
                    title="Pratinjau Lokasi CMS Maps"
                    src={resolveMapEmbedUrl(cmsDraft)}
                    className="w-full h-48 border-0"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                </div>
              )}
            </div>

            <div className="sm:col-span-2 pt-3 border-t border-stone-200">
              <h3 className="text-sm font-bold text-stone-900 mb-3">Pengaturan Isi Footer</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <textarea rows={2} placeholder="Tentang di Footer" value={cmsDraft.footerTentang} onChange={(e) => setCmsDraft({ ...cmsDraft, footerTentang: e.target.value })} className="sm:col-span-2 px-3 py-2 border border-stone-300 rounded-xl" />
                <input type="text" placeholder="Instagram" value={cmsDraft.footerInstagram} onChange={(e) => setCmsDraft({ ...cmsDraft, footerInstagram: e.target.value })} className="px-3 py-2 border border-stone-300 rounded-xl" />
                <input type="text" placeholder="Teks Copyright Footer" value={cmsDraft.footerCopyright} onChange={(e) => setCmsDraft({ ...cmsDraft, footerCopyright: e.target.value })} className="px-3 py-2 border border-stone-300 rounded-xl" />
              </div>
            </div>
          </div>
        </form>

        {/* GALERI FASILITAS LANDING PAGE FULL CRUD */}
        <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold text-stone-900">Kelola Galeri Fasilitas Landing Page (CRUD Gambar)</h2>
            <p className="text-xs text-stone-500">Tambah, ubah, atau hapus kartu foto fasilitas yang tampil langsung di halaman utama.</p>
          </div>

          <div className="bg-[#FAF9F6] border border-stone-200 rounded-xl p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <input
                type="text"
                placeholder="Judul Foto (mis. Ruang Bermain Indoor)"
                value={galJudul}
                onChange={(e) => setGalJudul(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
              />
              <input
                type="text"
                placeholder="Kategori (mis. Kamar VVIP / Area Sterilisasi)"
                value={galKategori}
                onChange={(e) => setGalKategori(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
              />
              <input
                type="text"
                placeholder="Deskripsi singkat fasilitas"
                value={galDeskripsi}
                onChange={(e) => setGalDeskripsi(e.target.value)}
                className="sm:col-span-2 px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg"
              />
              <div className="sm:col-span-2 flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <input
                  type="text"
                  placeholder="URL Foto (https://...) atau unggah lewat tombol di kanan"
                  value={galFotoUrl}
                  onChange={(e) => setGalFotoUrl(e.target.value)}
                  className="flex-1 w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-lg font-mono"
                />
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white border border-stone-300 hover:bg-stone-100 rounded-lg cursor-pointer shrink-0">
                  <Camera className="w-3.5 h-3.5 text-teal-700" />
                  {galUploading ? 'Mengunggah...' : 'Unggah Gambar'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setGalUploading(true);
                      try {
                        const res = await uploadMediaFile(file, 'cms_gallery');
                        setGalFotoUrl(res.url);
                        showToast('Foto galeri siap disimpan.', 'success');
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Gagal unggah foto galeri.', 'error');
                      } finally {
                        setGalUploading(false);
                      }
                    }}
                  />
                </label>
                {galFotoUrl && (
                  <img src={galFotoUrl} alt="Preview galeri" className="w-14 h-10 rounded-lg object-cover border border-stone-200 shrink-0" />
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={galUploading}
                onClick={async () => {
                  if (!galJudul.trim() || !galFotoUrl.trim()) {
                    showToast('Isi Judul dan Foto Galeri terlebih dahulu.', 'error');
                    return;
                  }
                  const itemId = galEditId || `gal_${Date.now()}`;
                  const item: GalleryItem = {
                    id: itemId,
                    judul: galJudul.trim(),
                    kategori: galKategori.trim() || 'Fasilitas',
                    fotoUrl: galFotoUrl.trim(),
                    deskripsi: galDeskripsi.trim(),
                  };
                  const existingList = cmsDraft.galeriList || [];
                  const nextList = galEditId
                    ? existingList.map((g) => (g.id === galEditId ? item : g))
                    : [...existingList, item];
                  const nextCms: CmsSettings = { ...cmsDraft, galeriList: nextList };
                  setCmsDraft(nextCms);
                  await setDoc(doc(db, 'settings', 'cms'), nextCms);
                  await onWriteAudit(
                    galEditId ? 'UPDATE' : 'CREATE',
                    'Galeri Landing Page',
                    itemId,
                    `${galEditId ? 'Perbarui' : 'Tambah'} foto galeri: ${item.judul}`,
                  );
                  showToast(`Foto "${item.judul}" disimpan ke galeri publik!`, 'success');
                  setGalEditId('');
                  setGalJudul('');
                  setGalKategori('');
                  setGalFotoUrl('');
                  setGalDeskripsi('');
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                {galEditId ? 'Simpan Perubahan Foto' : 'Tambah ke Galeri'}
              </button>
              {galEditId && (
                <button
                  type="button"
                  onClick={() => {
                    setGalEditId('');
                    setGalJudul('');
                    setGalKategori('');
                    setGalFotoUrl('');
                    setGalDeskripsi('');
                  }}
                  className="px-3 py-2 text-xs font-semibold bg-stone-200 rounded-lg"
                >
                  Batal Edit
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {(cmsDraft.galeriList || []).map((g) => (
              <div key={g.id} className="border border-stone-200 rounded-xl overflow-hidden bg-white flex flex-col">
                <div className="aspect-[4/3] bg-stone-100 overflow-hidden">
                  <img src={resolveAssetUrl(g.fotoUrl)} alt={g.judul} className="w-full h-full object-cover" />
                </div>
                <div className="p-3 flex-1 flex flex-col justify-between space-y-2 text-xs">
                  <div>
                    <p className="text-[11px] font-semibold text-teal-800">{g.kategori}</p>
                    <p className="font-bold text-stone-900">{g.judul}</p>
                    {g.deskripsi && <p className="text-stone-500 line-clamp-2 mt-0.5">{g.deskripsi}</p>}
                  </div>
                  <div className="flex items-center gap-3 pt-2 border-t border-stone-100">
                    <button
                      type="button"
                      onClick={() => {
                        setGalEditId(g.id);
                        setGalJudul(g.judul);
                        setGalKategori(g.kategori);
                        setGalFotoUrl(g.fotoUrl);
                        setGalDeskripsi(g.deskripsi || '');
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await confirmAction({
                          title: `Hapus Foto "${g.judul}"?`,
                          description: 'Foto akan dihapus dari galeri fasilitas di halaman utama.',
                          confirmLabel: 'Hapus',
                          danger: true,
                        });
                        if (!ok) return;
                        const nextList = (cmsDraft.galeriList || []).filter((item) => item.id !== g.id);
                        const nextCms: CmsSettings = { ...cmsDraft, galeriList: nextList };
                        setCmsDraft(nextCms);
                        await setDoc(doc(db, 'settings', 'cms'), nextCms);
                        await onWriteAudit('DELETE', 'Galeri Landing Page', g.id, `Hapus foto galeri: ${g.judul}`);
                        showToast(`Foto "${g.judul}" dihapus dari galeri.`, 'info');
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-red-600 hover:underline"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* OPERATIONAL RULES, BANK ACCOUNTS, FAQ & TERMS */}
        <form onSubmit={handleSaveOperational} className="bg-white border border-stone-200 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-stone-900">Aturan Operasional, Denda, Rekening & FAQ</h2>
            <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 inline-flex items-center gap-1.5">
              <Save className="w-4 h-4" />
              Simpan Aturan Operasional
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Jam Check-In</label>
              <input type="text" value={opDraft.jamCheckinDefault} onChange={(e) => setOpDraft({ ...opDraft, jamCheckinDefault: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Jam Check-Out</label>
              <input type="text" value={opDraft.jamCheckoutDefault} onChange={(e) => setOpDraft({ ...opDraft, jamCheckoutDefault: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Toleransi Telat (Menit)</label>
              <input type="number" value={opDraft.toleransiTelatMenit} onChange={(e) => setOpDraft({ ...opDraft, toleransiTelatMenit: Number(e.target.value) })} className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Batas Denda 1 Malam</label>
              <input type="text" value={opDraft.jamBatasDendaHarian} onChange={(e) => setOpDraft({ ...opDraft, jamBatasDendaHarian: e.target.value })} className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Jeda Sterilisasi (Jam)</label>
              <input type="number" value={opDraft.jedaSterilisasiJam} onChange={(e) => setOpDraft({ ...opDraft, jedaSterilisasiJam: Number(e.target.value) })} className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Batas Bayar (Menit)</label>
              <input type="number" value={opDraft.batasBayarMenit} onChange={(e) => setOpDraft({ ...opDraft, batasBayarMenit: Number(e.target.value) })} className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono-nums" />
            </div>
          </div>

          {/* Bank Accounts CRUD */}
          <div className="pt-3 border-t border-stone-200 space-y-3">
            <h3 className="text-sm font-bold text-stone-900">Rekening Bank & QRIS Pembayaran</h3>
            <div className="space-y-2">
              {opDraft.daftarRekening.map((acc, idx) => (
                <div key={idx} className="flex items-center justify-between p-2.5 bg-stone-50 rounded-xl text-xs">
                  <span><strong>{acc.bank}</strong> · {acc.noRekening} · a.n. {acc.atasNama}</span>
                  <button
                    type="button"
                    onClick={() => setOpDraft({ ...opDraft, daftarRekening: opDraft.daftarRekening.filter((_, i) => i !== idx) })}
                    className="text-red-600 hover:underline"
                  >
                    Hapus
                  </button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input type="text" placeholder="Nama Bank / QRIS" value={newBankName} onChange={(e) => setNewBankName(e.target.value)} className="px-3 py-2 text-xs border border-stone-300 rounded-lg" />
              <input type="text" placeholder="Nomor Rekening" value={newBankNo} onChange={(e) => setNewBankNo(e.target.value)} className="px-3 py-2 text-xs border border-stone-300 rounded-lg" />
              <input type="text" placeholder="Atas Nama" value={newBankHolder} onChange={(e) => setNewBankHolder(e.target.value)} className="px-3 py-2 text-xs border border-stone-300 rounded-lg" />
              <button
                type="button"
                onClick={() => {
                  if (!newBankName || !newBankNo) return;
                  setOpDraft({
                    ...opDraft,
                    daftarRekening: [...opDraft.daftarRekening, { bank: newBankName, noRekening: newBankNo, atasNama: newBankHolder || 'PawGuard', isActive: true }],
                  });
                  setNewBankName('');
                  setNewBankNo('');
                  setNewBankHolder('');
                }}
                className="px-3 py-2 text-xs font-semibold bg-stone-200 rounded-lg hover:bg-stone-300"
              >
                + Tambah Rekening
              </button>
            </div>
          </div>

          {/* Terms CRUD */}
          <div className="pt-3 border-t border-stone-200 space-y-2">
            <h3 className="text-sm font-bold text-stone-900">Syarat & Ketentuan</h3>
            {opDraft.syaratKetentuan.map((t, idx) => (
              <div key={idx} className="flex items-center justify-between gap-2 text-xs bg-stone-50 p-2.5 rounded-lg">
                <span>{idx + 1}. {t}</span>
                <button type="button" onClick={() => setOpDraft({ ...opDraft, syaratKetentuan: opDraft.syaratKetentuan.filter((_, i) => i !== idx) })} className="text-red-600">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <div className="flex gap-2">
              <input type="text" placeholder="Tambah poin syarat ketentuan..." value={newTermText} onChange={(e) => setNewTermText(e.target.value)} className="flex-1 px-3 py-2 text-xs border border-stone-300 rounded-lg" />
              <button
                type="button"
                onClick={() => {
                  if (!newTermText.trim()) return;
                  setOpDraft({ ...opDraft, syaratKetentuan: [...opDraft.syaratKetentuan, newTermText.trim()] });
                  setNewTermText('');
                }}
                className="px-3 py-2 text-xs font-semibold bg-stone-200 rounded-lg"
              >
                Tambah
              </button>
            </div>
          </div>

          {/* FAQ CRUD */}
          <div className="pt-3 border-t border-stone-200 space-y-2">
            <h3 className="text-sm font-bold text-stone-900">Daftar FAQ</h3>
            {opDraft.faqList.map((f, idx) => (
              <div key={idx} className="flex items-start justify-between gap-2 text-xs bg-stone-50 p-2.5 rounded-lg">
                <div>
                  <p className="font-bold">{f.tanya}</p>
                  <p className="text-stone-600">{f.jawab}</p>
                </div>
                <button type="button" onClick={() => setOpDraft({ ...opDraft, faqList: opDraft.faqList.filter((_, i) => i !== idx) })} className="text-red-600">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input type="text" placeholder="Pertanyaan FAQ" value={newFaqQ} onChange={(e) => setNewFaqQ(e.target.value)} className="px-3 py-2 text-xs border border-stone-300 rounded-lg" />
              <input type="text" placeholder="Jawaban FAQ" value={newFaqA} onChange={(e) => setNewFaqA(e.target.value)} className="px-3 py-2 text-xs border border-stone-300 rounded-lg" />
              <button
                type="button"
                onClick={() => {
                  if (!newFaqQ.trim() || !newFaqA.trim()) return;
                  setOpDraft({ ...opDraft, faqList: [...opDraft.faqList, { tanya: newFaqQ.trim(), jawab: newFaqA.trim() }] });
                  setNewFaqQ('');
                  setNewFaqA('');
                }}
                className="px-3 py-2 text-xs font-semibold bg-stone-200 rounded-lg"
              >
                + Tambah FAQ
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  // AUDIT LOGS VIEW
  const modules = Array.from(new Set(auditLogs.map((l) => l.modul)));
  const filteredLogs = auditFilterModul === 'ALL' ? auditLogs : auditLogs.filter((l) => l.modul === auditFilterModul);

  return (
    <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900">Audit Log Aktivitas Admin</h2>
          <p className="text-xs text-stone-500">Rekam jejak kronologis setiap aksi login 2FA, perubahan data, dan verifikasi.</p>
        </div>
        <select
          value={auditFilterModul}
          onChange={(e) => setAuditFilterModul(e.target.value)}
          className="px-3 py-2 text-xs border border-stone-300 rounded-lg"
        >
          <option value="ALL">Semua Modul</option>
          {modules.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="text-stone-500 border-b border-stone-200">
            <tr>
              <th className="py-2 pr-3">Waktu</th>
              <th className="py-2 pr-3">Admin</th>
              <th className="py-2 pr-3">Aksi</th>
              <th className="py-2 pr-3">Modul</th>
              <th className="py-2">Ringkasan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {filteredLogs.map((l) => (
              <tr key={l.id}>
                <td className="py-2.5 pr-3 font-mono-nums text-stone-500 whitespace-nowrap">
                  {new Date(l.timestamp).toLocaleString('id-ID')}
                </td>
                <td className="py-2.5 pr-3 font-semibold text-stone-900">{l.adminNama}</td>
                <td className="py-2.5 pr-3 font-mono font-bold text-teal-800">{l.aksi}</td>
                <td className="py-2.5 pr-3">{l.modul}</td>
                <td className="py-2.5 text-stone-700">{l.ringkasanPerubahan}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
