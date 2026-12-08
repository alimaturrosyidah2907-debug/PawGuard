import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, runTransaction } from 'firebase/firestore';
import {
  auth,
  authPersistencePromise,
  db,
  googleProvider,
  handleFirestoreError,
  isFirebaseConfigured,
  OperationType,
  testConnection,
} from './firebase-config';
import type {
  AdminRecord,
  CageSlot,
  CageUnit,
  CmsSettings,
  OperationalSettings,
  PackagePlan,
  UserProfile,
} from './types/pawguard';
import {
  DEFAULT_CMS_SETTINGS,
  DEFAULT_OPERATIONAL_SETTINGS,
  seedInitialMasterDataToFirestore,
} from './utils/seedData';
import { pruneActiveTabs } from './utils/pawguardLogic';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider, useToast } from './components/ToastProvider';
import { FirebaseSetupGuide } from './components/FirebaseSetupGuide';
import { PublicFooter, PublicHeader } from './components/PublicHeaderFooter';
import { LandingPage } from './components/LandingPage';
import { UserDashboard } from './components/UserDashboard';
import { AdminLogin2FA, clearAdmin2FASession } from './components/AdminLogin2FA';
import { AdminDashboard } from './components/AdminDashboard';

type AppRoute = 'home' | 'dashboard' | 'booking' | 'admin';

interface BookingPreset {
  packageId?: string;
  petType?: 'Kucing' | 'Anjing';
  checkinDate?: string;
  checkoutDate?: string;
}

const TAB_STORAGE_KEY = 'pawguard_tab_id';
const TAB_CHANNEL_NAME = 'pawguard_presence_dedup';

function generateTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

let cachedTabIdPromise: Promise<string> | null = null;
let activePresenceChannel: BroadcastChannel | null = null;

function resolveUniqueTabId(): Promise<string> {
  if (cachedTabIdPromise) return cachedTabIdPromise;

  cachedTabIdPromise = new Promise<string>((resolve) => {
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(TAB_STORAGE_KEY);
    } catch {
      stored = null;
    }

    const commitTabId = (id: string) => {
      try {
        sessionStorage.setItem(TAB_STORAGE_KEY, id);
      } catch {
        // Ignore storage errors
      }
      resolve(id);
    };

    if (typeof BroadcastChannel === 'undefined') {
      commitTabId(stored || generateTabId());
      return;
    }

    if (!activePresenceChannel) {
      activePresenceChannel = new BroadcastChannel(TAB_CHANNEL_NAME);
    }
    const channel = activePresenceChannel;

    if (!stored) {
      const freshId = generateTabId();
      channel.addEventListener('message', (evt) => {
        const msg = evt.data as { type?: string; tabId?: string } | undefined;
        if (msg?.type === 'PING_TAB' && msg.tabId === freshId) {
          channel.postMessage({ type: 'PONG_IN_USE', tabId: freshId });
        }
      });
      commitTabId(freshId);
      return;
    }

    // Stored ID exists: verify via BroadcastChannel whether an open sibling tab already owns it (Duplicate Tab)
    let finalizedId = stored;
    let settled = false;

    const finalize = (chosenId: string) => {
      if (settled) return;
      settled = true;
      finalizedId = chosenId;
      commitTabId(finalizedId);
    };

    const timer = window.setTimeout(() => {
      finalize(stored);
    }, 80);

    channel.addEventListener('message', (evt) => {
      const msg = evt.data as { type?: string; tabId?: string } | undefined;
      if (!settled && msg?.type === 'PONG_IN_USE' && msg.tabId === stored) {
        window.clearTimeout(timer);
        finalize(generateTabId());
        return;
      }
      if (settled && msg?.type === 'PING_TAB' && msg.tabId === finalizedId) {
        channel.postMessage({ type: 'PONG_IN_USE', tabId: finalizedId });
      }
    });

    channel.postMessage({ type: 'PING_TAB', tabId: stored });
  });

  return cachedTabIdPromise;
}

function capActiveTabs(tabs: Record<string, number>, maxEntries = 35): Record<string, number> {
  const entries = Object.entries(tabs);
  if (entries.length <= maxEntries) return tabs;
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function parseRouteFromLocation(): AppRoute {
  const cleanPath = window.location.pathname.toLowerCase();
  const cleanHash = window.location.hash.toLowerCase();
  if (cleanPath === '/adminpaw.html' || cleanPath.endsWith('/adminpaw.html') || cleanHash.startsWith('#/admin')) {
    return 'admin';
  }
  if (cleanHash.startsWith('#/booking')) return 'booking';
  if (cleanHash.startsWith('#/dashboard')) return 'dashboard';
  return 'home';
}

function getNormalizedBaseUrl(): string {
  const raw = import.meta.env.BASE_URL || '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

function PawGuardAppContent() {
  const { showToast } = useToast();

  const [route, setRoute] = useState<AppRoute>(() => parseRouteFromLocation());
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [verifiedAdmin, setVerifiedAdmin] = useState<AdminRecord | null>(null);

  const [packages, setPackages] = useState<PackagePlan[]>([]);
  const [cages, setCages] = useState<CageUnit[]>([]);
  const [slots, setSlots] = useState<CageSlot[]>([]);
  const [operational, setOperational] = useState<OperationalSettings>(DEFAULT_OPERATIONAL_SETTINGS);
  const [cms, setCms] = useState<CmsSettings>(DEFAULT_CMS_SETTINGS);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  const [pendingBookingPreset, setPendingBookingPreset] = useState<BookingPreset | null>(null);
  const pendingNavigateRouteRef = useRef<'dashboard' | 'booking' | null>(null);
  const loginIncrementedForUidRef = useRef<string | null>(null);
  const activeTabIdRef = useRef<string | null>(null);

  const navigate = useCallback((nextRoute: AppRoute) => {
    setRoute(nextRoute);
    const isAdminHtml = window.location.pathname.toLowerCase().endsWith('/adminpaw.html');

    if (nextRoute === 'admin') {
      if (!isAdminHtml && window.location.hash !== '#/admin') {
        window.location.hash = '#/admin';
      }
    } else {
      const targetHash =
        nextRoute === 'dashboard' ? '#/dashboard' : nextRoute === 'booking' ? '#/booking' : '#/';
      if (isAdminHtml) {
        window.history.pushState({}, '', `${getNormalizedBaseUrl()}${targetHash}`);
      } else if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const isAdminHtml = window.location.pathname.toLowerCase().endsWith('/adminpaw.html');
    if (!isAdminHtml && !window.location.hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/`);
    }
    const syncRoute = () => setRoute(parseRouteFromLocation());
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
    };
  }, []);

  // Test Firestore connection + Subscribe to public real-time collections
  useEffect(() => {
    if (!isFirebaseConfigured) return;

    testConnection().then((ok) => {
      if (!ok) {
        showToast('Koneksi Cloud Firestore sedang offline. Periksa jaringan Anda.', 'error');
      }
    });

    const unsubPackages = onSnapshot(
      query(collection(db, 'packages'), limit(50)),
      (snap) => {
        setPackages(snap.docs.map((d) => d.data() as PackagePlan));
        setLoadingCatalog(false);
      },
      (err) => {
        setLoadingCatalog(false);
        handleFirestoreError(err, OperationType.LIST, 'packages');
      },
    );

    const unsubCages = onSnapshot(
      query(collection(db, 'cages'), limit(150)),
      (snap) => setCages(snap.docs.map((d) => d.data() as CageUnit)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'cages'),
    );

    const unsubSlots = onSnapshot(
      query(collection(db, 'cage_slots'), limit(400)),
      (snap) => setSlots(snap.docs.map((d) => d.data() as CageSlot)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'cage_slots'),
    );

    const unsubOperational = onSnapshot(
      doc(db, 'settings', 'operational'),
      (snap) => {
        if (snap.exists()) {
          setOperational({ ...DEFAULT_OPERATIONAL_SETTINGS, ...(snap.data() as Partial<OperationalSettings>) });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/operational'),
    );

    const unsubCms = onSnapshot(
      doc(db, 'settings', 'cms'),
      (snap) => {
        if (snap.exists()) {
          setCms({ ...DEFAULT_CMS_SETTINGS, ...(snap.data() as Partial<CmsSettings>) });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/cms'),
    );

    return () => {
      unsubPackages();
      unsubCages();
      unsubSlots();
      unsubOperational();
      unsubCms();
    };
  }, [showToast]);

  const touchTabPresence = useCallback(async (user: User, tabId: string, incrementLogin: boolean) => {
    if (!user.emailVerified) return;
    const userRef = doc(db, 'users', user.uid);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const deviceInfo = (navigator.userAgent || 'Browser').slice(0, 180);

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (snap.exists()) {
        const prev = snap.data() as UserProfile;
        const cleaned = pruneActiveTabs(prev.activeTabs, nowMs);
        cleaned[tabId] = nowMs;
        const boundedTabs = capActiveTabs(cleaned);

        tx.update(userRef, {
          namaLengkap: user.displayName || prev.namaLengkap || 'Pelanggan PawGuard',
          ...(user.photoURL ? { fotoProfil: user.photoURL.slice(0, 580) } : {}),
          activeTabs: boundedTabs,
          isOnline: true,
          lastActiveAt: nowIso,
          deviceInfo,
          ...(incrementLogin
            ? {
                lastLoginAt: nowIso,
                totalLogin: (prev.totalLogin || 0) + 1,
              }
            : {}),
        });
      } else {
        const newProfile: UserProfile = {
          uid: user.uid,
          namaLengkap: user.displayName || 'Pelanggan PawGuard',
          email: user.email || '',
          ...(user.photoURL ? { fotoProfil: user.photoURL.slice(0, 580) } : {}),
          isOnline: true,
          lastLoginAt: nowIso,
          lastActiveAt: nowIso,
          totalLogin: 1,
          deviceInfo,
          activeTabs: { [tabId]: nowMs },
          createdAt: nowIso,
        };
        tx.set(userRef, newProfile);
      }
    });
  }, []);

  const removeTabPresence = useCallback(async (uid: string, tabId: string) => {
    const userRef = doc(db, 'users', uid);
    const nowMs = Date.now();
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) return;
      const prev = snap.data() as UserProfile;
      const cleaned = pruneActiveTabs(prev.activeTabs, nowMs);
      delete cleaned[tabId];
      const boundedTabs = capActiveTabs(cleaned);
      const stillOnline = Object.keys(boundedTabs).length > 0;
      tx.update(userRef, {
        activeTabs: boundedTabs,
        isOnline: stillOnline,
        lastActiveAt: new Date(nowMs).toISOString(),
      });
    });
  }, []);

  // Auth listener (multi-tab browserLocalPersistence) + Anti-collision Multi-Tab Presence
  useEffect(() => {
    if (!isFirebaseConfigured) return;

    let cancelled = false;
    let unsubAuth: (() => void) | null = null;
    let unsubUserProfile: (() => void) | null = null;
    let heartbeatTimer: number | null = null;

    Promise.all([authPersistencePromise, resolveUniqueTabId()]).then(([, tabId]) => {
      if (cancelled) return;
      activeTabIdRef.current = tabId;

      unsubAuth = onAuthStateChanged(auth, async (user) => {
        if (cancelled) return;
        if (unsubUserProfile) {
          unsubUserProfile();
          unsubUserProfile = null;
        }
        if (heartbeatTimer) {
          window.clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }

        setFbUser(user);
        setAuthReady(true);

        if (!user) {
          setUserProfile(null);
          setVerifiedAdmin(null);
          loginIncrementedForUidRef.current = null;
          return;
        }

        const currentRoute = parseRouteFromLocation();
        if (currentRoute !== 'admin' && user.emailVerified) {
          const userRef = doc(db, 'users', user.uid);
          const shouldIncrementLogin = loginIncrementedForUidRef.current !== user.uid;
          loginIncrementedForUidRef.current = user.uid;

          try {
            await touchTabPresence(user, tabId, shouldIncrementLogin);
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
          }

          if (cancelled) return;

          unsubUserProfile = onSnapshot(
            userRef,
            (snap) => {
              if (snap.exists()) {
                setUserProfile(snap.data() as UserProfile);
                if (pendingNavigateRouteRef.current) {
                  const target = pendingNavigateRouteRef.current;
                  pendingNavigateRouteRef.current = null;
                  navigate(target);
                }
              }
            },
            (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}`),
          );

          // 30-second heartbeat for this tab (never overrides sibling tabs/devices)
          heartbeatTimer = window.setInterval(() => {
            if (auth.currentUser && auth.currentUser.uid === user.uid) {
              touchTabPresence(auth.currentUser, tabId, false).catch(() => {});
            }
          }, 30000);
        }
      });
    });

    const handleTabVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const current = auth.currentUser;
      const tabId = activeTabIdRef.current;
      if (!current || !tabId || parseRouteFromLocation() === 'admin') return;
      touchTabPresence(current, tabId, false).catch(() => {});
    };

    const handleTabClose = () => {
      const current = auth.currentUser;
      const tabId = activeTabIdRef.current;
      if (!current || !tabId || parseRouteFromLocation() === 'admin') return;
      removeTabPresence(current.uid, tabId).catch(() => {});
    };

    document.addEventListener('visibilitychange', handleTabVisible);
    window.addEventListener('pagehide', handleTabClose);
    window.addEventListener('beforeunload', handleTabClose);

    return () => {
      cancelled = true;
      if (unsubAuth) unsubAuth();
      if (unsubUserProfile) unsubUserProfile();
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleTabVisible);
      window.removeEventListener('pagehide', handleTabClose);
      window.removeEventListener('beforeunload', handleTabClose);
    };
  }, [navigate, removeTabPresence, touchTabPresence]);

  const handleLoginGoogle = async () => {
    try {
      await authPersistencePromise;
      await signInWithPopup(auth, googleProvider);
      showToast('Berhasil masuk dengan akun Google!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Login Google dibatalkan.', 'error');
    }
  };

  const handleLogoutUser = async () => {
    const tabId = activeTabIdRef.current || (await resolveUniqueTabId());
    if (fbUser && parseRouteFromLocation() !== 'admin') {
      try {
        await removeTabPresence(fbUser.uid, tabId);
      } catch {
        // Non-blocking
      }
    }
    clearAdmin2FASession();
    await signOut(auth);
    setVerifiedAdmin(null);
    navigate('home');
    showToast('Anda telah keluar dari akun.', 'info');
  };

  const handleStartBooking = async (preset?: BookingPreset) => {
    if (preset) setPendingBookingPreset(preset);
    if (fbUser) {
      navigate('booking');
    } else {
      pendingNavigateRouteRef.current = 'booking';
      await handleLoginGoogle();
    }
  };

  const handleSeedInitialData = async () => {
    await seedInitialMasterDataToFirestore();
    showToast('Data Paket, Kandang, CMS & Aturan Operasional awal berhasil disimpan ke Cloud Firestore!', 'success');
  };

  if (!isFirebaseConfigured) {
    return <FirebaseSetupGuide />;
  }

  // Admin 2FA / Dashboard route
  if (route === 'admin') {
    if (!verifiedAdmin) {
      return (
        <AdminLogin2FA
          onVerifiedAdmin={(adm) => setVerifiedAdmin(adm)}
          onBackHome={() => navigate('home')}
        />
      );
    }

    return (
      <AdminDashboard
        admin={verifiedAdmin}
        packages={packages}
        cages={cages}
        slots={slots}
        operational={operational}
        cms={cms}
        onSeedInitialData={handleSeedInitialData}
        onNavigateHome={() => navigate('home')}
        onLogout={handleLogoutUser}
      />
    );
  }

  const canSeedFromPublic =
    Boolean(verifiedAdmin) || fbUser?.email === 'alimaturrosyidah2907@gmail.com';
  const isMemberRoute = route === 'dashboard' || route === 'booking';

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F6]">
      <PublicHeader
        cms={cms}
        user={fbUser}
        onLoginGoogle={handleLoginGoogle}
        onNavigate={(next) => navigate(next)}
        currentRoute={isMemberRoute ? 'dashboard' : route}
      />

      <main className="flex-1">
        {isMemberRoute ? (
          !authReady || (fbUser && !userProfile) ? (
            <div className="max-w-lg mx-auto px-4 py-20 text-center space-y-3">
              <div className="w-10 h-10 border-4 border-teal-700 border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-sm font-semibold text-stone-700">
                Memulihkan sesi akun PawGuard...
              </p>
            </div>
          ) : userProfile ? (
            <UserDashboard
              userProfile={userProfile}
              packages={packages}
              cages={cages}
              slots={slots}
              operational={operational}
              cms={cms}
              initialBookingPreset={
                route === 'booking' ? (pendingBookingPreset ?? {}) : pendingBookingPreset
              }
              onClearInitialPreset={() => {
                setPendingBookingPreset(null);
                if (route === 'booking') navigate('dashboard');
              }}
              onLogout={handleLogoutUser}
            />
          ) : (
            <div className="max-w-md mx-auto my-16 bg-white border border-stone-200 rounded-2xl p-8 text-center space-y-4 shadow-sm">
              <h1 className="text-xl font-extrabold text-stone-900">
                Masuk untuk Mengakses Dashboard
              </h1>
              <p className="text-sm text-stone-600 leading-relaxed">
                Silakan masuk menggunakan akun Google Anda untuk melihat pesanan penitipan, Garasi Anabul, dan membuat booking baru.
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5 pt-2 justify-center">
                <button
                  type="button"
                  onClick={() => {
                    pendingNavigateRouteRef.current = route === 'booking' ? 'booking' : 'dashboard';
                    handleLoginGoogle();
                  }}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 transition-colors"
                >
                  Masuk dengan Google
                </button>
                <button
                  type="button"
                  onClick={() => navigate('home')}
                  className="px-5 py-2.5 text-sm font-semibold text-stone-700 bg-stone-100 rounded-xl hover:bg-stone-200 transition-colors"
                >
                  Kembali ke Beranda
                </button>
              </div>
            </div>
          )
        ) : (
          <LandingPage
            cms={cms}
            operational={operational}
            packages={packages}
            cages={cages}
            slots={slots}
            user={fbUser}
            loadingCatalog={loadingCatalog}
            onStartBooking={handleStartBooking}
            onSeedInitialData={handleSeedInitialData}
            canSeed={canSeedFromPublic}
          />
        )}
      </main>

      <PublicFooter cms={cms} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <PawGuardAppContent />
      </ToastProvider>
    </ErrorBoundary>
  );
}

