import { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { AuthScreen, ModeSelectionScreen } from './components/AuthAndModeGate';
import { DriverWorkspace } from './components/driver/DriverWorkspace';
import { OwnerWorkspace } from './components/owner/OwnerWorkspace';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { auth, testFirestoreConnection } from './lib/firebase';
import { getUserProfile, upsertUserProfile } from './lib/firestoreService';
import { isNativePlatform, signOutNativeFirebase } from './lib/nativeBridge';
import { getOwnerDarkMode, saveOwnerDarkMode } from './lib/offlineStore';
import type { OperatingMode, UserProfile } from './types/tracker';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [mode, setMode] = useState<OperatingMode | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(getOwnerDarkMode);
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

  // Sync Tailwind v4 `.dark` class on <html> and keep native Android system bar icons readable
  useEffect(() => {
    const root = document.documentElement;
    const useDarkChrome = !authReady || (darkMode && mode !== 'DRIVER');
    if (darkMode && mode !== 'DRIVER') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    if (isNativePlatform()) {
      void SystemBars.setStyle({
        style: useDarkChrome ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
      }).catch(() => {
        // Ignore if SystemBars plugin is unavailable on older platform shells
      });
    }
  }, [authReady, darkMode, mode]);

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

  const handleSelectMode = async (
    chosenMode: OperatingMode,
    phone: string,
    customDisplayName?: string
  ) => {
    if (!user) return;
    await upsertUserProfile({
      uid: user.uid,
      email: user.email || '',
      displayName: customDisplayName?.trim() || user.displayName || 'User',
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

  if (!authReady) {
    return (
      <div className="min-h-dvh bg-[#0F2557] text-white flex flex-col items-center justify-center p-safe">
        <div className="text-2xl font-extrabold tracking-tight">NotePad</div>
        <p className="mt-2 text-xs text-blue-200">Initializing secure tracking session...</p>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  if (!mode) {
    return (
      <ModeSelectionScreen
        user={user}
        phone={profile?.phone || ''}
        onSelectMode={handleSelectMode}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (mode === 'DRIVER') {
    return (
      <DriverWorkspace
        user={user}
        profile={profile}
        isOnline={isOnline}
        initialPairCode={initialPairCode}
        onSwitchToOwnerMode={() => void handleSwitchMode('OWNER')}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  return (
    <OwnerWorkspace
      user={user}
      profile={profile}
      isOnline={isOnline}
      darkMode={darkMode}
      onToggleDarkMode={toggleDarkMode}
      onSwitchToDriverMode={() => void handleSwitchMode('DRIVER')}
      onSignOut={() => void handleSignOut()}
    />
  );
}
