import { Database, KeyRound } from 'lucide-react';

export function FirebaseSetupGuide() {
  return (
    <div className="min-h-screen bg-[#FAF9F6] flex items-center justify-center p-6">
      <div className="max-w-xl w-full bg-white border border-stone-200 rounded-2xl p-8 space-y-6">
        <div className="flex items-center gap-3 text-teal-800">
          <Database className="w-7 h-7 shrink-0" />
          <div>
            <h1 className="text-xl font-bold text-stone-900">Konfigurasi Firebase Diperlukan</h1>
            <p className="text-sm text-stone-600">
              Hubungkan proyek Firebase Anda agar PawGuard dapat berjalan secara real-time.
            </p>
          </div>
        </div>

        <ol className="space-y-3 text-sm text-stone-700 list-decimal list-inside leading-relaxed">
          <li>Buka Firebase Console dan buat proyek baru atau pilih proyek yang sudah ada.</li>
          <li>Aktifkan layanan <strong>Cloud Firestore</strong>, <strong>Authentication (Google & Email/Password)</strong>, dan <strong>Storage</strong>.</li>
          <li>Salin objek <code className="font-mono text-xs bg-stone-100 px-1.5 py-0.5 rounded">firebaseConfig</code> dari Project Settings ke file <code className="font-mono text-xs bg-stone-100 px-1.5 py-0.5 rounded">firebase-applet-config.json</code>.</li>
          <li>Muat ulang halaman ini setelah nilai <code className="font-mono text-xs bg-stone-100 px-1.5 py-0.5 rounded">apiKey</code> terisi.</li>
        </ol>

        <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 text-xs font-mono text-stone-700 overflow-x-auto">
          <div className="flex items-center gap-2 text-stone-500 mb-2 font-sans font-semibold">
            <KeyRound className="w-3.5 h-3.5" />
            Contoh Struktur firebase-applet-config.json
          </div>
          <pre>{`{
  "apiKey": "AIzaSy...",
  "authDomain": "proyek-anda.firebaseapp.com",
  "projectId": "proyek-anda",
  "storageBucket": "proyek-anda.firebasestorage.app",
  "appId": "1:12345:web:abcdef",
  "firestoreDatabaseId": "(default)"
}`}</pre>
        </div>
      </div>
    </div>
  );
}
