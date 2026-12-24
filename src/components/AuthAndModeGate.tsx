import React, { useState } from 'react';
import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import {
  ArrowRight,
  Lock,
  Navigation,
  ShieldCheck,
  Smartphone,
  Truck,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { getFriendlyErrorMessage } from '../lib/errors';
import {
  isNativePlatform,
  signInWithNativeGoogleCredentialManager,
} from '../lib/nativeBridge';
import type { OperatingMode } from '../types/tracker';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthGateProps {
  onSignedIn?: () => void;
}

export const AuthScreen: React.FC<AuthGateProps> = ({ onSignedIn }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      if (isNativePlatform()) {
        const { idToken } = await signInWithNativeGoogleCredentialManager();
        const credential = GoogleAuthProvider.credential(idToken);
        await signInWithCredential(auth, credential);
      } else {
        await signInWithPopup(auth, googleProvider);
      }
      onSignedIn?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      const lower = msg.toLowerCase();
      if (lower.includes('popup-closed-by-user')) {
        setError('Sign-in popup was closed before completing authentication.');
      } else if (
        lower.includes('cancel') ||
        lower.includes('user_canceled') ||
        lower.includes('getcredentialcancellationexception')
      ) {
        setError('Google Sign-In was canceled before completing authentication.');
      } else if (
        lower.includes('no credentials available') ||
        lower.includes('nocredentialexception')
      ) {
        setError(
          'No eligible Google account or credential found on this device. Ensure a Google account is signed in on Android and Firebase SHA-1/SHA-256 + google-services.json are configured.'
        );
      } else if (lower.includes('auth/network-request-failed')) {
        setError(
          'Network error contacting Firebase Authentication (auth/network-request-failed). Check internet connectivity, disable VPN/ad-blockers/Private DNS blocking googleapis.com or firebaseapp.com, and confirm your Firebase API key restrictions allow this app.'
        );
      } else if (
        lower.includes('default firebaseapp is not initialized') ||
        lower.includes('will_be_overridden')
      ) {
        setError(
          'Native Firebase Android configuration (google-services.json) is missing or incomplete in this APK build.'
        );
      } else {
        setError(getFriendlyErrorMessage(err, 'Unable to sign in with Google. Please try again.'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 flex flex-col pb-safe">
      <header className="w-full pt-safe px-safe">
        <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="text-lg font-extrabold tracking-tight text-[#0F2557] dark:text-white whitespace-nowrap shrink-0">
            NotePad
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton compact />
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-xs font-semibold tracking-wide text-[#0F2557] dark:text-blue-400">
            Multi-Vehicle Live Tracking · Offline SMS Fallback · One-Way Privacy
          </p>
          <h1
            className="text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.12]"
            style={{ textWrap: 'balance' }}
          >
            Monitor every delivery vehicle with driver consent and real-time arrival alerts.
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
            One application with dedicated <strong>Owner Mode</strong> and <strong>Driver Mode</strong>. Pair driver smartphones securely, track live GPS coordinates over Firebase or offline SMS format, and receive owner-only proximity and arrival notifications.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Strict One-Way Sharing
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Location flows strictly Driver to Owner. Drivers never see owner GPS or delivery alerts.
              </p>
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Independent Controls
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Pause, resume, or disable individual vehicles or the entire fleet without losing history.
              </p>
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Offline Resilience
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Local GPS buffering with auto-sync plus validated SMS coordinate fallback when data drops.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-8 shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-[#0F2557] text-white flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h2 className="mt-5 text-2xl font-bold text-slate-900 dark:text-white">
              Sign in to continue
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Authenticate with your Google account to register vehicles as an Owner or pair your smartphone as a Driver.
            </p>

            {error && (
              <div className="mt-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={loading}
              className="mt-6 w-full min-h-[48px] inline-flex items-center justify-center gap-3 rounded-xl bg-[#0F2557] px-5 py-3 text-sm font-semibold text-white hover:bg-[#193a82] transition-colors disabled:opacity-60"
            >
              <Lock className="w-4 h-4" />
              {loading ? 'Signing in...' : 'Continue with Google'}
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs text-slate-500 dark:text-slate-400">
              <p>
                Verified Firebase Authentication protects every vehicle record, pairing code, and telemetry upload.
              </p>
              <p>
                Install this PWA onto both Owner and Driver smartphones for full-screen mobile operation.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

interface ModeSelectionProps {
  user: User;
  phone: string;
  onSelectMode: (mode: OperatingMode, phone: string, displayName?: string) => Promise<void>;
  onSignOut: () => void;
}

export const ModeSelectionScreen: React.FC<ModeSelectionProps> = ({
  user,
  phone: initialPhone,
  onSelectMode,
  onSignOut,
}) => {
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [phone, setPhone] = useState(initialPhone);
  const [savingMode, setSavingMode] = useState<OperatingMode | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);

  const choose = async (mode: OperatingMode) => {
    setModeError(null);
    setSavingMode(mode);
    try {
      await onSelectMode(mode, phone.trim(), displayName.trim() || user.displayName || 'User');
    } catch (err) {
      setModeError(getFriendlyErrorMessage(err, 'Unable to save your profile. Please try again.'));
    } finally {
      setSavingMode(null);
    }
  };

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 flex flex-col pb-safe">
      <header className="w-full pt-safe px-safe border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
        <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-6">
          <div className="text-lg font-extrabold tracking-tight text-[#0F2557] dark:text-white whitespace-nowrap shrink-0">
            NotePad
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[36px] text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Signed in as {user.displayName || user.email} · {user.email}
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
            Select Operating Mode for This Device
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            You can switch modes anytime from Settings, though Owner phones normally run Owner Mode and vehicle phones run Driver Mode.
          </p>
        </div>

        <div className="mt-6 max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="user-display-name"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Your Full Name
            </label>
            <input
              id="user-display-name"
              type="text"
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Enter your name"
              className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
            />
          </div>
          <div>
            <label
              htmlFor="user-phone"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Mobile Number (optional — SMS fallback)
            </label>
            <input
              id="user-phone"
              type="tel"
              maxLength={32}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
            />
          </div>
        </div>

        {modeError && (
          <div className="mt-4 max-w-2xl rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300">
            {modeError}
          </div>
        )}

        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Owner Mode Card */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-2xl bg-[#0F2557] text-white flex items-center justify-center">
                <Truck className="w-6 h-6" />
              </div>
              <h2 className="mt-5 text-xl font-bold text-slate-900 dark:text-white">
                Owner / Fleet Monitor Mode
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Install on the vehicle owner&apos;s phone or desktop to add multiple vehicles, generate secure pairing codes, view the live map, manage dynamic destinations, and receive delivery alerts.
              </p>
              <ul className="mt-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                <li>· Monitor multiple vehicles on one interactive map</li>
                <li>· One-tap Connect &amp; Track + individual/master pause controls</li>
                <li>· Owner-only Haversine proximity, arrival &amp; departure alerts</li>
                <li>· Trip history, CSV/PDF reports, SMS coordinate import &amp; RBAC</li>
              </ul>
            </div>

            <button
              type="button"
              onClick={() => void choose('OWNER')}
              disabled={savingMode !== null}
              className="mt-6 w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2557] px-4 py-3 text-sm font-semibold text-white hover:bg-[#193a82] transition-colors disabled:opacity-60"
            >
              {savingMode === 'OWNER' ? 'Opening Owner Mode...' : 'Enter Owner Mode'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Driver Mode Card */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center">
                <Navigation className="w-6 h-6" />
              </div>
              <h2 className="mt-5 text-xl font-bold text-slate-900 dark:text-white">
                Driver Mode
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Install on each vehicle driver&apos;s smartphone to pair via a time-limited code and share GPS location strictly one-way with explicit consent and quiet operation.
              </p>
              <ul className="mt-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                <li>· Transparent Start, Pause, Resume &amp; Stop tracking controls</li>
                <li>· Automatic offline GPS buffering and SMS fallback composer</li>
                <li>· Zero destination or delivery alert noise on driver&apos;s phone</li>
                <li>· Emergency SOS button + custom themes &amp; launcher appearance</li>
              </ul>
            </div>

            <button
              type="button"
              onClick={() => void choose('DRIVER')}
              disabled={savingMode !== null}
              className="mt-6 w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-700 transition-colors disabled:opacity-60"
            >
              <Smartphone className="w-4 h-4" />
              {savingMode === 'DRIVER' ? 'Opening Driver Mode...' : 'Enter Driver Mode'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
