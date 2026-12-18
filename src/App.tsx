import { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { AuthScreen, ModeSelectionScreen } from './components/AuthAndModeGate';
import { DriverWorkspace } from './components/driver/DriverWorkspace';
import { OwnerWorkspace } from './components/owner/OwnerWorkspace';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { auth, testFirestoreConnection } from './lib/firebase';
import { getUserProfile, upsertUserProfile } from './lib/firestoreService';
import { signOutNativeFirebase } from './lib/nativeBridge';
import { getOwnerDarkMode, saveOwnerDarkMode } from './lib/offlineStore';
import type { OperatingMode, UserProfile } from './types/tracker';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [mode, setMode] = useState<OperatingMode | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(getOwnerDarkMode);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [initialPairCode, setInitialPairCode] = useState('');
  const isOnline = useOnlineStatus();

  // Check URL deep-link (?mode=driver&pair=SVT-XXXXXX)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlPair = params.get('pair');
    const urlMode = params.get('mode');
    if (urlPair) {
      setInitialPairCode(urlPair.toUpperCase());
    }
    if (urlMode === 'driver') {
      setMode('DRIVER');
    }
  }, []);

  // Listen to Google Maps Platform Demo Key quota event (Section 8 Case A)
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode && mode !== 'DRIVER') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode, mode]);

  // Verify Firestore connection on boot + subscribe to Auth state
  useEffect(() => {
    void testFirestoreConnection();

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          const existing = await getUserProfile(nextUser.uid);
          setProfile(existing);
          if (existing?.preferredMode) {
            setMode((curr) => curr ?? existing.preferredMode);
          }
        } catch (err) {
          console.error('Failed to load profile:', err);
        }
      } else {
        setProfile(null);
      }
      setAuthReady(true);
    });

    return unsub;
  }, []);

  const handleSelectMode = async (chosenMode: OperatingMode, phone: string) => {
    if (!user) return;
    await upsertUserProfile({
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || 'User',
      phone,
      preferredMode: chosenMode,
    });
    const updated = await getUserProfile(user.uid);
    setProfile(updated);
    setMode(chosenMode);
  };

  const handleSwitchMode = async (target: OperatingMode) => {
    setMode(target);
    if (user) {
      await upsertUserProfile({
        uid: user.uid,
        email: user.email || '',
        displayName: profile?.displayName || user.displayName || 'User',
        phone: profile?.phone || '',
        preferredMode: target,
      });
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    await signOutNativeFirebase();
    setMode(null);
    setProfile(null);
  };

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      saveOwnerDarkMode(next);
      return next;
    });
  };

  const quotaBanner = mapsQuotaExceeded ? (
    <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
      <span>
        Google Maps Platform quota reached. If you are the app owner, visit{' '}
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="underline font-semibold text-amber-950 hover:text-amber-800"
        >
          maps developer site
        </a>{' '}
        for instructions to update your account.
      </span>
    </div>
  ) : null;

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0F2557] text-white flex flex-col items-center justify-center p-6">
        <div className="text-2xl font-extrabold tracking-tight">NotePad</div>
        <p className="mt-2 text-xs text-blue-200">Initializing secure tracking session...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {quotaBanner}
        <AuthScreen />
      </>
    );
  }

  if (!mode) {
    return (
      <>
        {quotaBanner}
        <ModeSelectionScreen
          user={user}
          phone={profile?.phone || ''}
          onSelectMode={handleSelectMode}
          onSignOut={() => void handleSignOut()}
        />
      </>
    );
  }

  if (mode === 'DRIVER') {
    return (
      <>
        {quotaBanner}
        <DriverWorkspace
          user={user}
          profile={profile}
          isOnline={isOnline}
          initialPairCode={initialPairCode}
          onSwitchToOwnerMode={() => void handleSwitchMode('OWNER')}
          onSignOut={() => void handleSignOut()}
        />
      </>
    );
  }

  return (
    <>
      {quotaBanner}
      <OwnerWorkspace
        user={user}
        profile={profile}
        isOnline={isOnline}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
        onSwitchToDriverMode={() => void handleSwitchMode('DRIVER')}
        onSignOut={() => void handleSignOut()}
      />
    </>
  );
}
