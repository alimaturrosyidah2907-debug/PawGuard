import { useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { ArrowLeft, KeyRound, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  auth,
  authPersistencePromise,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase-config';
import type { AdminRecord, AuditLog } from '../types/pawguard';
import { sha256Hex } from '../utils/crypto';
import { useToast } from './ToastProvider';

const BOOTSTRAPPED_OWNER_EMAIL = 'alimaturrosyidah2907@gmail.com';
const ADMIN_2FA_SESSION_KEY = 'pawguard_admin_2fa_session';
const ADMIN_2FA_TTL_MS = 12 * 60 * 60 * 1000;

export function saveAdmin2FASession(uid: string): void {
  try {
    sessionStorage.setItem(
      ADMIN_2FA_SESSION_KEY,
      JSON.stringify({ uid, verifiedAt: Date.now() }),
    );
  } catch {
    // Ignore storage quota issues
  }
}

export function getAdmin2FASessionUid(): string | null {
  try {
    const raw = sessionStorage.getItem(ADMIN_2FA_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: string; verifiedAt?: number };
    if (!parsed?.uid || typeof parsed.verifiedAt !== 'number') return null;
    if (Date.now() - parsed.verifiedAt > ADMIN_2FA_TTL_MS) {
      sessionStorage.removeItem(ADMIN_2FA_SESSION_KEY);
      return null;
    }
    return parsed.uid;
  } catch {
    return null;
  }
}

export function clearAdmin2FASession(): void {
  try {
    sessionStorage.removeItem(ADMIN_2FA_SESSION_KEY);
  } catch {
    // Ignore
  }
}

interface Props {
  onVerifiedAdmin: (admin: AdminRecord) => void;
  onBackHome: () => void;
}

export function AdminLogin2FA({ onVerifiedAdmin, onBackHome }: Props) {
  const { showToast } = useToast();

  const [stage, setStage] = useState<'factor1' | 'factor2_pin' | 'bootstrap_pin'>('factor1');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [adminName, setAdminName] = useState('');

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [adminDoc, setAdminDoc] = useState<AdminRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const writeAuditLog = async (entry: Omit<AuditLog, 'id' | 'timestamp'>) => {
    const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await setDoc(doc(db, 'audit_logs', id), {
        id,
        ...entry,
        timestamp: new Date().toISOString(),
      });
    } catch {
      // Non-blocking on audit log write failure
    }
  };

  const evaluateFactor1User = async (user: User, allowSessionRestore = false) => {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    if (!snap.exists()) {
      clearAdmin2FASession();
      if (user.email === BOOTSTRAPPED_OWNER_EMAIL && user.emailVerified) {
        setAuthUser(user);
        setAdminName(user.displayName || 'Admin Utama PawGuard');
        setStage('bootstrap_pin');
        setErrorMsg('');
        return;
      }
      await signOut(auth);
      setErrorMsg('Akun ini tidak terdaftar atau tidak memiliki hak akses Admin aktif.');
      return;
    }

    const record = snap.data() as AdminRecord;
    if (!record.isActive) {
      clearAdmin2FASession();
      await signOut(auth);
      setErrorMsg('Akun Admin Anda sedang dinonaktifkan.');
      return;
    }

    if (record.lockedUntil && record.lockedUntil > Date.now()) {
      clearAdmin2FASession();
      const minsLeft = Math.ceil((record.lockedUntil - Date.now()) / 60000);
      await signOut(auth);
      setErrorMsg(`Akun Admin terkunci sementara karena salah PIN 3 kali. Coba lagi dalam ${minsLeft} menit.`);
      return;
    }

    if (allowSessionRestore && getAdmin2FASessionUid() === user.uid) {
      onVerifiedAdmin(record);
      return;
    }

    setAuthUser(user);
    setAdminDoc(record);
    setPin('');
    setStage('factor2_pin');
    setErrorMsg('');
  };

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;

    authPersistencePromise.then(() => {
      if (cancelled) return;
      unsub = onAuthStateChanged(auth, async (user) => {
        if (cancelled || !user) return;
        const verifiedUid = getAdmin2FASessionUid();
        if (verifiedUid === user.uid) {
          await evaluateFactor1User(user, true);
        }
      });
    });

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, []);

  const handleFactor1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      await evaluateFactor1User(cred.user);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        setErrorMsg(
          'Metode login Email/Password belum diaktifkan di Firebase Console (Authentication → Sign-in method). Anda dapat mengaktifkannya di Firebase Console atau masuk menggunakan tombol Google Admin di bawah.',
        );
      } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setErrorMsg('Email atau kata sandi Admin salah.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal verifikasi Tahap 1.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleAdminLogin = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await evaluateFactor1User(cred.user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Login Google Admin dibatalkan.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateBootstrapPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser) return;
    if (!/^\d{6}$/.test(pin)) {
      setErrorMsg('PIN harus berupa tepat 6 digit angka.');
      return;
    }
    if (pin !== confirmPin) {
      setErrorMsg('Konfirmasi PIN tidak cocok.');
      return;
    }
    setLoading(true);
    try {
      const pinHash = await sha256Hex(pin);
      const newAdmin: AdminRecord = {
        uid: authUser.uid,
        namaAdmin: adminName.trim() || 'Admin PawGuard',
        email: authUser.email || '',
        role: 'admin',
        pinHash,
        isActive: true,
        failedAttempts: 0,
        lockedUntil: 0,
        lastLoginAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      await setDoc(doc(db, 'admins', authUser.uid), newAdmin);
      saveAdmin2FASession(newAdmin.uid);
      await writeAuditLog({
        adminId: newAdmin.uid,
        adminNama: newAdmin.namaAdmin,
        aksi: 'LOGIN_2FA',
        modul: 'Autentikasi',
        targetId: newAdmin.uid,
        ringkasanPerubahan: 'Registrasi PIN 2FA perdana & login Admin berhasil.',
      });
      showToast('PIN 2FA Admin tersimpan. Selamat datang di Command Center!', 'success');
      onVerifiedAdmin(newAdmin);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${authUser.uid}`);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || !adminDoc) return;
    if (!/^\d{6}$/.test(pin)) {
      setErrorMsg('Masukkan 6 digit angka PIN.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const enteredHash = await sha256Hex(pin);
      if (enteredHash === adminDoc.pinHash) {
        const nowIso = new Date().toISOString();
        await updateDoc(doc(db, 'admins', adminDoc.uid), {
          failedAttempts: 0,
          lockedUntil: 0,
          lastLoginAt: nowIso,
        });
        saveAdmin2FASession(adminDoc.uid);
        await writeAuditLog({
          adminId: adminDoc.uid,
          adminNama: adminDoc.namaAdmin,
          aksi: 'LOGIN_2FA',
          modul: 'Autentikasi',
          targetId: adminDoc.uid,
          ringkasanPerubahan: 'Verifikasi 2FA (Email/Google + PIN 6 digit) berhasil.',
        });
        showToast(`Selamat datang kembali, ${adminDoc.namaAdmin}.`, 'success');
        onVerifiedAdmin({ ...adminDoc, failedAttempts: 0, lockedUntil: 0, lastLoginAt: nowIso });
      } else {
        const nextFails = (adminDoc.failedAttempts || 0) + 1;
        if (nextFails >= 3) {
          clearAdmin2FASession();
          const lockUntil = Date.now() + 15 * 60 * 1000;
          await updateDoc(doc(db, 'admins', adminDoc.uid), {
            failedAttempts: nextFails,
            lockedUntil: lockUntil,
          });
          await writeAuditLog({
            adminId: adminDoc.uid,
            adminNama: adminDoc.namaAdmin,
            aksi: 'FAILED_PIN',
            modul: 'Keamanan 2FA',
            targetId: adminDoc.uid,
            ringkasanPerubahan: 'Salah memasukkan PIN 3 kali berturut-turut. Sesi diputus & akun dikunci 15 menit.',
          });
          await signOut(auth);
          setStage('factor1');
          setAdminDoc(null);
          setPin('');
          setErrorMsg('PIN salah 3 kali berturut-turut! Sesi diputus otomatis dan akun dikunci selama 15 menit.');
        } else {
          await updateDoc(doc(db, 'admins', adminDoc.uid), { failedAttempts: nextFails });
          setAdminDoc({ ...adminDoc, failedAttempts: nextFails });
          setPin('');
          setErrorMsg(`PIN tidak sesuai. Sisa percobaan: ${3 - nextFails} kali sebelum akun dikunci.`);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memverifikasi PIN.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] flex flex-col items-center justify-center p-4">
      <div className="max-w-md w-full bg-white border border-stone-200 rounded-2xl p-8 space-y-6 shadow-sm">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 hover:text-stone-900"
          >
            <ArrowLeft className="w-4 h-4" />
            Kembali ke Beranda
          </button>
          <span className="text-xs font-mono-nums font-semibold text-teal-800">2FA Admin Portal</span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-teal-800">
            <ShieldCheck className="w-6 h-6" />
            <h1 className="text-xl font-extrabold text-stone-900">
              {stage === 'factor1'
                ? 'Masuk Admin — Tahap 1'
                : stage === 'bootstrap_pin'
                  ? 'Atur PIN Keamanan 6 Digit'
                  : 'Verifikasi PIN 6 Digit — Tahap 2'}
            </h1>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed">
            {stage === 'factor1'
              ? 'Autentikasi dua faktor wajib: verifikasi kredensial akun Admin yang terdaftar di Cloud Firestore.'
              : stage === 'bootstrap_pin'
                ? 'Akun pemilik terdeteksi. Buat PIN 6 digit pribadi Anda (disimpan terenkripsi SHA-256).'
                : `Masukkan PIN 6 digit untuk ${adminDoc?.namaAdmin}. Maksimal 3 kali percobaan.`}
          </p>
        </div>

        {errorMsg && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs text-red-800 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {stage === 'factor1' && (
          <div className="space-y-4">
            <form onSubmit={handleFactor1Submit} className="space-y-3.5">
              <div>
                <label htmlFor="adm-email" className="block text-xs font-semibold text-stone-700 mb-1">
                  Email Khusus Admin
                </label>
                <input
                  id="adm-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@domain-anda.com"
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
                />
              </div>
              <div>
                <label htmlFor="adm-pass" className="block text-xs font-semibold text-stone-700 mb-1">
                  Kata Sandi
                </label>
                <input
                  id="adm-pass"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4" />
                {loading ? 'Memverifikasi...' : 'Lanjut ke Verifikasi PIN'}
              </button>
            </form>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-stone-200" />
              <span className="shrink mx-3 text-[11px] text-stone-400">atau akun Google Admin terdaftar</span>
              <div className="flex-grow border-t border-stone-200" />
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleAdminLogin}
              className="w-full py-2.5 px-4 text-sm font-semibold text-stone-800 bg-stone-100 rounded-xl hover:bg-stone-200 transition-colors"
            >
              Masuk Google Admin (Tahap 1)
            </button>
          </div>
        )}

        {stage === 'bootstrap_pin' && (
          <form onSubmit={handleCreateBootstrapPin} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Nama Tampilan Admin</label>
              <input
                type="text"
                required
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Buat PIN 6 Digit</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                required
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                placeholder="6 digit angka"
                className="w-full px-3.5 py-2.5 text-center text-lg tracking-[0.5em] font-mono-nums border border-stone-300 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Konfirmasi PIN 6 Digit</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                required
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                placeholder="Ulangi 6 digit"
                className="w-full px-3.5 py-2.5 text-center text-lg tracking-[0.5em] font-mono-nums border border-stone-300 rounded-xl"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800"
            >
              {loading ? 'Menyimpan PIN...' : 'Aktifkan Admin & Masuk Dashboard'}
            </button>
          </form>
        )}

        {stage === 'factor2_pin' && (
          <form onSubmit={handleVerifyPin} className="space-y-4">
            <div>
              <label htmlFor="pin-input" className="block text-xs font-semibold text-stone-700 mb-1.5">
                PIN Keamanan 6 Digit
              </label>
              <input
                id="pin-input"
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoFocus
                required
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                placeholder="••••••"
                className="w-full px-4 py-3 text-center text-2xl tracking-[0.6em] font-mono-nums border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-700"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Hapus', '0', 'Reset'].map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    if (k === 'Hapus') setPin((p) => p.slice(0, -1));
                    else if (k === 'Reset') setPin('');
                    else if (pin.length < 6) setPin((p) => p + k);
                  }}
                  className="py-2.5 text-sm font-bold bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-xl font-mono-nums"
                >
                  {k}
                </button>
              ))}
            </div>
            <button
              type="submit"
              disabled={loading || pin.length !== 6}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <KeyRound className="w-4 h-4" />
              {loading ? 'Memeriksa PIN...' : 'Verifikasi & Buka Dashboard'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
