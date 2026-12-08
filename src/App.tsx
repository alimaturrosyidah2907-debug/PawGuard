import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { collection, doc, getDoc, limit, onSnapshot, query, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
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
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider, useToast } from './components/ToastProvider';
import { FirebaseSetupGuide } from './components/FirebaseSetupGuide';
import { PublicFooter, PublicHeader } from './components/PublicHeaderFooter';
import { LandingPage } from './components/LandingPage';
import { UserDashboard } from './components/UserDashboard';
import { AdminLogin2FA } from './components/AdminLogin2FA';
import { AdminDashboard } from './components/AdminDashboard';

type AppRoute = 'home' | 'dashboard' | 'admin';

interface BookingPreset {
  packageId?: string;
  petType?: 'Kucing' | 'Anjing';
  checkinDate?: string;
  checkoutDate?: string;
}

function getRouteFromPath(pathname: string): AppRoute {
  const clean = pathname.toLowerCase();
  if (clean.startsWith('/admin')) return 'admin';
  if (clean.startsWith('/dashboard')) return 'dashboard';
  return 'home';
}

function PawGuardAppContent() {
  const { showToast } = useToast();

  const [route, setRoute] = useState<AppRoute>(() => getRouteFromPath(window.location.pathname));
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
  const pendingNavigateDashboardRef = useRef(false);
  const lastUpsertedUidRef = useRef<string | null>(null);

  const navigate = useCallback((nextRoute: AppRoute) => {
    setRoute(nextRoute);
    const targetPath =
      nextRoute === 'admin' ? '/admin-login' : nextRoute === 'dashboard' ? '/dashboard' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(getRouteFromPath(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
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

  // Auth listener + User Upsert + Real-time Presence Heartbeat
  useEffect(() => {
    if (!isFirebaseConfigured) return;

    let unsubUserProfile: (() => void) | null = null;
    let heartbeatTimer: number | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubUserProfile) {
        unsubUserProfile();
        unsubUserProfile = null;
      }
      if (heartbeatTimer) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }

      setFbUser(user);

      if (!user) {
        setUserProfile(null);
        setVerifiedAdmin(null);
        lastUpsertedUidRef.current = null;
        return;
      }

      // If currently on /admin route, AdminLogin2FA manages Factor 1 + Factor 2 PIN verification
      const currentRoute = getRouteFromPath(window.location.pathname);
      if (currentRoute !== 'admin' && user.emailVerified) {
        // Subscribe to live user profile
        const userRef = doc(db, 'users', user.uid);
        if (lastUpsertedUidRef.current !== user.uid) {
          lastUpsertedUidRef.current = user.uid;
          try {
            const existing = await getDoc(userRef);
            const nowIso = new Date().toISOString();
            const deviceInfo = (navigator.userAgent || 'Browser').slice(0, 180);
            if (existing.exists()) {
              const prev = existing.data() as UserProfile;
              await updateDoc(userRef, {
                namaLengkap: user.displayName || prev.namaLengkap || 'Pelanggan PawGuard',
                ...(user.photoURL ? { fotoProfil: user.photoURL.slice(0, 580) } : {}),
                isOnline: true,
                lastLoginAt: nowIso,
                lastActiveAt: nowIso,
                totalLogin: (prev.totalLogin || 0) + 1,
                deviceInfo,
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
                createdAt: nowIso,
              };
              await setDoc(userRef, newProfile);
            }
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
          }
        }

        unsubUserProfile = onSnapshot(
          userRef,
          (snap) => {
            if (snap.exists()) {
              setUserProfile(snap.data() as UserProfile);
              if (pendingNavigateDashboardRef.current) {
                pendingNavigateDashboardRef.current = false;
                navigate('dashboard');
              }
            }
          },
          (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}`),
        );

        // 30-second presence heartbeat
        heartbeatTimer = window.setInterval(() => {
          if (document.visibilityState === 'visible') {
            updateDoc(userRef, {
              isOnline: true,
              lastActiveAt: new Date().toISOString(),
            }).catch(() => {});
          }
        }, 30000);
      }
    });

    const handleVisibilityOrUnload = () => {
      const current = auth.currentUser;
      if (!current) return;
      const isHidden = document.visibilityState === 'hidden';
      updateDoc(doc(db, 'users', current.uid), {
        isOnline: !isHidden,
        lastActiveAt: new Date().toISOString(),
      }).catch(() => {});
    };

    document.addEventListener('visibilitychange', handleVisibilityOrUnload);
    window.addEventListener('beforeunload', handleVisibilityOrUnload);

    return () => {
      unsubAuth();
      if (unsubUserProfile) unsubUserProfile();
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleVisibilityOrUnload);
      window.removeEventListener('beforeunload', handleVisibilityOrUnload);
    };
  }, [navigate]);

  const handleLoginGoogle = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Berhasil masuk dengan akun Google!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Login Google dibatalkan.', 'error');
    }
  };

  const handleLogoutUser = async () => {
    if (fbUser) {
      try {
        await updateDoc(doc(db, 'users', fbUser.uid), {
          isOnline: false,
          lastActiveAt: new Date().toISOString(),
        });
      } catch {
        // Non-blocking
      }
    }
    await signOut(auth);
    setVerifiedAdmin(null);
    navigate('home');
    showToast('Anda telah keluar dari akun.', 'info');
  };

  const handleStartBooking = async (preset?: BookingPreset) => {
    if (preset) setPendingBookingPreset(preset);
    if (fbUser) {
      navigate('dashboard');
    } else {
      pendingNavigateDashboardRef.current = true;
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

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F6]">
      <PublicHeader
        cms={cms}
        user={fbUser}
        onLoginGoogle={handleLoginGoogle}
        onNavigate={navigate}
        currentRoute={route}
      />

      <main className="flex-1">
        {route === 'dashboard' && userProfile ? (
          <UserDashboard
            userProfile={userProfile}
            packages={packages}
            cages={cages}
            slots={slots}
            operational={operational}
            cms={cms}
            initialBookingPreset={pendingBookingPreset}
            onClearInitialPreset={() => setPendingBookingPreset(null)}
            onLogout={handleLogoutUser}
          />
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

      <PublicFooter cms={cms} onNavigateAdmin={() => navigate('admin')} />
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
