import { useEffect, useState } from 'react';
import { doc, writeBatch } from 'firebase/firestore';
import { Clock, Upload, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType, uploadMediaFile } from '../firebase-config';
import type { BookingRecord, OperationalSettings, PaymentRecord, PaymentStage } from '../types/pawguard';
import { formatRupiah } from '../utils/pawguardLogic';
import { useToast } from './ToastProvider';

interface Props {
  booking: BookingRecord;
  operational: OperationalSettings;
  tahapOverride?: PaymentStage;
  nominalOverride?: number;
  onClose: () => void;
}

export function UserCheckoutModal({
  booking,
  operational,
  tahapOverride,
  nominalOverride,
  onClose,
}: Props) {
  const { showToast } = useToast();
  const activeAccounts = operational.daftarRekening.filter((r) => r.isActive);
  const [selectedBank, setSelectedBank] = useState(
    activeAccounts[0] ? `${activeAccounts[0].bank} - ${activeAccounts[0].noRekening}` : 'Transfer Bank',
  );
  const [buktiFile, setBuktiFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() => {
    if (!booking.batasWaktuBayar) return 0;
    return Math.max(0, Math.floor((Date.parse(booking.batasWaktuBayar) - Date.now()) / 1000));
  });

  const isInitialPending = booking.statusBooking === 'pending_payment' && !tahapOverride;
  const amountDue =
    nominalOverride ??
    (booking.statusBooking === 'pending_payment'
      ? booking.nominalWajibBayar ?? booking.totalTagihan
      : booking.sisaTagihan ?? booking.totalTagihan);
  const stage: PaymentStage =
    tahapOverride || (booking.jenisPembayaran === 'DP 50%' && (booking.nominalSudahBayar ?? 0) === 0 ? 'DP' : 'Pelunasan');

  // Real-time countdown & auto-cancel at 00:00:00
  useEffect(() => {
    if (!isInitialPending || !booking.batasWaktuBayar) return;
    const deadlineMs = Date.parse(booking.batasWaktuBayar);

    const tick = async () => {
      const secs = Math.max(0, Math.floor((deadlineMs - Date.now()) / 1000));
      setRemainingSeconds(secs);
      if (secs <= 0 && booking.statusBooking === 'pending_payment') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'bookings', booking.id), { statusBooking: 'expired' });
          batch.update(doc(db, 'cage_slots', `slot_${booking.id}`), { statusBooking: 'expired' });
          await batch.commit();
          showToast(`Batas waktu bayar ${booking.kodeBooking} habis. Pesanan otomatis kadaluarsa.`, 'error');
          onClose();
        } catch {
          // Ignore race if already updated
        }
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [isInitialPending, booking, onClose, showToast]);

  const hh = String(Math.floor(remainingSeconds / 3600)).padStart(2, '0');
  const mm = String(Math.floor((remainingSeconds % 3600) / 60)).padStart(2, '0');
  const ss = String(remainingSeconds % 60).padStart(2, '0');

  const handleUploadProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buktiFile) {
      showToast('Unggah foto bukti transfer terlebih dahulu.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const uploaded = await uploadMediaFile(buktiFile, `payments/${booking.userId}`);
      const paymentId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const paymentDoc: PaymentRecord = {
        id: paymentId,
        bookingId: booking.id,
        kodeBooking: booking.kodeBooking,
        userId: booking.userId,
        userNama: booking.userNama || '',
        tahapBayar: stage,
        metodeBayar: selectedBank,
        nominal: amountDue,
        buktiTransferUrl: uploaded.url,
        statusVerifikasi: 'pending',
        createdAt: new Date().toISOString(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'payments', paymentId), paymentDoc);
      if (booking.statusBooking === 'pending_payment') {
        batch.update(doc(db, 'bookings', booking.id), { statusBooking: 'waiting_verification' });
        batch.update(doc(db, 'cage_slots', `slot_${booking.id}`), {
          statusBooking: 'waiting_verification',
        });
      }
      await batch.commit();

      showToast('Bukti pembayaran berhasil dikirim! Admin segera memverifikasi.', 'success');
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `payments/${booking.id}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-modal-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/60 p-4 overflow-y-auto"
    >
      <div className="bg-white border border-stone-200 rounded-2xl max-w-lg w-full p-6 space-y-5 my-8 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 pb-4">
          <div>
            <p className="text-xs font-mono-nums font-semibold text-teal-800">{booking.kodeBooking}</p>
            <h2 id="checkout-modal-title" className="text-xl font-bold text-stone-900">
              Checkout & Unggah Bukti Transfer
            </h2>
          </div>
          <button
            type="button"
            aria-label="Tutup modal checkout"
            onClick={onClose}
            className="p-1.5 text-stone-400 hover:text-stone-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isInitialPending && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-amber-900 text-sm">
              <Clock className="w-5 h-5 text-amber-700 shrink-0" />
              <span>Batas Waktu Bayar Otomatis</span>
            </div>
            <span className="text-lg font-extrabold font-mono-nums text-amber-900">
              {hh}:{mm}:{ss}
            </span>
          </div>
        )}

        <div className="bg-[#FAF9F6] border border-stone-200 rounded-xl p-4 space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-stone-600">Tahap Pembayaran</span>
            <span className="font-semibold text-stone-900">{stage}</span>
          </div>
          <div className="flex justify-between items-baseline">
            <span className="text-stone-600">Nominal Transfer</span>
            <span className="text-xl font-extrabold font-mono-nums text-teal-800">
              {formatRupiah(amountDue)}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-stone-700">Rekening Tujuan Resmi PawGuard</p>
          <div className="space-y-2">
            {activeAccounts.map((acc) => {
              const label = `${acc.bank} - ${acc.noRekening}`;
              return (
                <label
                  key={label}
                  className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer text-sm ${
                    selectedBank === label ? 'border-teal-700 bg-teal-50/50' : 'border-stone-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="radio"
                      name="bank"
                      checked={selectedBank === label}
                      onChange={() => setSelectedBank(label)}
                      className="accent-teal-700"
                    />
                    <div>
                      <p className="font-bold text-stone-900">{acc.bank}</p>
                      <p className="text-xs text-stone-500">a.n. {acc.atasNama}</p>
                    </div>
                  </div>
                  <span className="font-mono-nums font-bold text-stone-800">{acc.noRekening}</span>
                </label>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleUploadProof} className="space-y-4 pt-2 border-t border-stone-200">
          <div>
            <label htmlFor="proof-file" className="block text-xs font-semibold text-stone-700 mb-1.5">
              Unggah Foto Bukti Transfer (JPG/PNG)
            </label>
            <input
              id="proof-file"
              type="file"
              accept="image/*"
              required
              onChange={(e) => setBuktiFile(e.target.files?.[0] || null)}
              className="w-full text-sm text-stone-700 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-800 hover:file:bg-teal-100"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-4 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            <Upload className="w-4 h-4" />
            {submitting ? 'Mengunggah Bukti...' : 'Kirim Bukti Pembayaran'}
          </button>
        </form>
      </div>
    </div>
  );
}
