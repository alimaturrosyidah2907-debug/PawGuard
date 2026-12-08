import type { User } from 'firebase/auth';
import { LogIn, LayoutDashboard, MapPin, MessageCircle, Shield } from 'lucide-react';
import type { CmsSettings } from '../types/pawguard';
import { buildWhatsAppLink } from '../utils/pawguardLogic';

interface HeaderProps {
  cms: CmsSettings;
  user: User | null;
  onLoginGoogle: () => void;
  onNavigate: (route: 'home' | 'dashboard' | 'admin') => void;
  currentRoute: string;
}

export function PublicHeader({ cms, user, onLoginGoogle, onNavigate, currentRoute }: HeaderProps) {
  const scrollToSection = (id: string) => {
    if (currentRoute !== 'home') {
      onNavigate('home');
      window.setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
      }, 120);
      return;
    }
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-30 bg-[#FAF9F6]/95 border-b border-stone-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#beranda"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('home');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="text-xl font-extrabold tracking-tight text-teal-800 whitespace-nowrap shrink-0 font-display"
        >
          {cms.headerBrand || 'PawGuard'}
        </a>

        {/* Zone 2: 4-5 Concise Single-Line Navigation Links */}
        <nav aria-label="Navigasi Utama" className="hidden md:flex items-center gap-7 text-sm font-medium text-stone-600">
          <button
            type="button"
            onClick={() => scrollToSection('beranda')}
            className="hover:text-teal-800 transition-colors whitespace-nowrap shrink-0"
          >
            Beranda
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('tur-3d')}
            className="hover:text-teal-800 transition-colors whitespace-nowrap shrink-0"
          >
            Tur 3D
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('paket')}
            className="hover:text-teal-800 transition-colors whitespace-nowrap shrink-0"
          >
            Paket
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('kalkulator')}
            className="hover:text-teal-800 transition-colors whitespace-nowrap shrink-0"
          >
            Kalkulator
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('lokasi')}
            className="hover:text-teal-800 transition-colors whitespace-nowrap shrink-0"
          >
            Lokasi & FAQ
          </button>
        </nav>

        {/* Zone 3: 1 Primary Action Button */}
        <div className="flex items-center shrink-0">
          {user ? (
            <button
              type="button"
              onClick={() => onNavigate(currentRoute === 'dashboard' ? 'home' : 'dashboard')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
            >
              <LayoutDashboard className="w-4 h-4" />
              {currentRoute === 'dashboard' ? 'Kembali ke Beranda' : 'Dashboard Saya'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onLoginGoogle}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4" />
              {cms.headerCtaLabel || 'Masuk Google'}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

interface FooterProps {
  cms: CmsSettings;
  onNavigateAdmin: () => void;
}

export function PublicFooter({ cms, onNavigateAdmin }: FooterProps) {
  const waHref = buildWhatsAppLink(
    cms.whatsappAdmin,
    'Halo Admin PawGuard, saya ingin bertanya mengenai layanan penitipan hewan.',
  );

  return (
    <footer className="bg-stone-900 text-stone-300 border-t border-stone-800 mt-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
        <div className="space-y-3">
          <span className="text-lg font-extrabold text-white font-display block">
            {cms.headerBrand || 'PawGuard'}
          </span>
          <p className="text-sm text-stone-400 leading-relaxed max-w-sm">
            {cms.footerTentang}
          </p>
        </div>

        <div className="space-y-2.5 text-sm">
          <p className="font-semibold text-white">Lokasi & Operasional</p>
          <p className="text-stone-400 flex items-start gap-2">
            <MapPin className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
            <span>{cms.mapAlamat}</span>
          </p>
          <p className="text-stone-400">{cms.mapJamBuka}</p>
        </div>

        <div className="space-y-3 text-sm">
          <p className="font-semibold text-white">Kontak Cepat</p>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-stone-900 bg-amber-400 rounded-lg hover:bg-amber-300 transition-colors whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4" />
              Chat WhatsApp Resmi
            </a>
          </div>
          <p className="text-xs text-stone-400">Instagram: {cms.footerInstagram}</p>
        </div>
      </div>

      <div className="border-t border-stone-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-stone-500">
          <p>{cms.footerCopyright}</p>
          <a
            href="/admin-login"
            onClick={(e) => {
              e.preventDefault();
              onNavigateAdmin();
            }}
            className="inline-flex items-center gap-1.5 text-stone-500 hover:text-stone-300 transition-colors whitespace-nowrap"
          >
            <Shield className="w-3.5 h-3.5" />
            Portal Admin
          </a>
        </div>
      </div>
    </footer>
  );
}
