import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  AlertOctagon,
  Battery,
  CalendarClock,
  Check,
  CheckCircle2,
  CloudUpload,
  Compass,
  Copy,
  KeyRound,
  LogOut,
  MessageSquare,
  Navigation,
  Palette,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  Signal,
  Square,
  Unlink,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getFriendlyErrorMessage } from '../../lib/errors';
import {
  claimPairingCodeAtomic,
  createNotification,
  lookupPairingCode,
  pushDriverTelemetry,
  startVehicleTrip,
  updateActiveTrip,
} from '../../lib/firestoreService';
import {
  buildSmsComposeUri,
  buildSmsLocationPayload,
  formatLocationSource,
  formatRelativeTime,
  haversineDistanceKm,
  isImplausibleGpsJump,
  isWithinSchedule,
} from '../../lib/geo';
import {
  enqueueOfflineLocation,
  getDriverAppearance,
  getOfflineLocationQueue,
  removeOfflineLocationsByIds,
  saveDriverAppearance,
  savePairedVehicleHint,
} from '../../lib/offlineStore';
import {
  checkAndRequestNativeLocationPermissions,
  isNativeAndroid,
  startNativeBackgroundLocationWatch,
  stopNativeBackgroundLocationWatch,
  type NativeBackgroundWatchHandle,
} from '../../lib/nativeBridge';
import {
  DEFAULT_DRIVER_APPEARANCE,
  type DriverAppearancePrefs,
  type DriverThemeId,
  type LauncherIconId,
  type OfflineQueuedLocation,
  type PairingCode,
  type TripPoint,
  type UserProfile,
  type Vehicle,
  type VehicleLocation,
} from '../../types/tracker';
import { ConfirmDialog } from '../ConfirmDialog';
import { PWAInstallButton } from '../PWAInstallButton';

interface DriverWorkspaceProps {
  user: User;
  profile: UserProfile | null;
  isOnline: boolean;
  initialPairCode?: string;
  onSwitchToOwnerMode: () => void;
  onSignOut: () => void;
}

const LAUNCHER_NAME_PRESETS = [
  'NotePad',
  'Smart Vehicle',
  'My Tracker',
  'Vehicle Monitor',
  'Driver App',
];

const THEME_CONFIGS: Record<
  DriverThemeId,
  {
    label: string;
    subtitle: string;
    pageBg: string;
    cardBg: string;
    textPrimary: string;
    textMuted: string;
    accentBtn: string;
    fontClass: string;
  }
> = {
  standard: {
    label: 'Standard Smart Vehicle',
    subtitle: 'Signature navy & clean white telemetry layout',
    pageBg: 'bg-slate-50 text-slate-900',
    cardBg: 'bg-white border-slate-200',
    textPrimary: 'text-slate-900',
    textMuted: 'text-slate-500',
    accentBtn: 'bg-[#0F2557] hover:bg-[#193a82] text-white',
    fontClass: '',
  },
  notes: {
    label: 'Notes-Inspired',
    subtitle: 'Warm paper canvas with clean editorial rules',
    pageBg: 'bg-amber-50/60 text-stone-900',
    cardBg: 'bg-[#FFFDF7] border-amber-200/80',
    textPrimary: 'text-stone-900',
    textMuted: 'text-stone-500',
    accentBtn: 'bg-amber-700 hover:bg-amber-800 text-white',
    fontClass: '',
  },
  notepad: {
    label: 'Notepad-Inspired',
    subtitle: 'Minimal monospace ledger layout with high contrast',
    pageBg: 'bg-stone-100 text-stone-900',
    cardBg: 'bg-white border-stone-300',
    textPrimary: 'text-stone-900',
    textMuted: 'text-stone-500',
    accentBtn: 'bg-stone-800 hover:bg-stone-900 text-white',
    fontClass: 'font-mono',
  },
  calculator: {
    label: 'Calculator-Inspired',
    subtitle: 'High-contrast numeric keypad aesthetic',
    pageBg: 'bg-zinc-900 text-zinc-100',
    cardBg: 'bg-zinc-800 border-zinc-700',
    textPrimary: 'text-zinc-50',
    textMuted: 'text-zinc-400',
    accentBtn: 'bg-orange-500 hover:bg-orange-600 text-white',
    fontClass: 'font-mono',
  },
  light: {
    label: 'Clean Light Mode',
    subtitle: 'Crisp high-daylight contrast for sunny dashboards',
    pageBg: 'bg-white text-slate-900',
    cardBg: 'bg-slate-50 border-slate-200',
    textPrimary: 'text-slate-900',
    textMuted: 'text-slate-600',
    accentBtn: 'bg-slate-900 hover:bg-slate-800 text-white',
    fontClass: '',
  },
  dark: {
    label: 'Night Dark Mode',
    subtitle: 'Low-glare dark interface for night driving',
    pageBg: 'bg-slate-950 text-slate-100',
    cardBg: 'bg-slate-900 border-slate-800',
    textPrimary: 'text-white',
    textMuted: 'text-slate-400',
    accentBtn: 'bg-blue-600 hover:bg-blue-700 text-white',
    fontClass: '',
  },
};

const LauncherIconPreview: React.FC<{ iconId: LauncherIconId; size?: number }> = ({
  iconId,
  size = 48,
}) => {
  switch (iconId) {
    case 'compass-route':
      return (
        <div
          style={{ width: size, height: size }}
          className="rounded-2xl bg-emerald-700 text-white flex items-center justify-center shadow-sm"
        >
          <Compass className="w-6 h-6" />
        </div>
      );
    case 'fleet-radar':
      return (
        <div
          style={{ width: size, height: size }}
          className="rounded-2xl bg-slate-900 text-blue-400 flex items-center justify-center shadow-sm"
        >
          <Radio className="w-6 h-6" />
        </div>
      );
    case 'minimal-mono':
      return (
        <div
          style={{ width: size, height: size }}
          className="rounded-2xl bg-zinc-800 text-white flex items-center justify-center shadow-sm font-mono font-bold text-sm"
        >
          SV
        </div>
      );
    case 'vehicle-pulse':
      return (
        <div
          style={{ width: size, height: size }}
          className="rounded-2xl bg-blue-700 text-white flex items-center justify-center shadow-sm"
        >
          <Navigation className="w-6 h-6" />
        </div>
      );
    case 'shield-pin':
    default:
      return (
        <div
          style={{ width: size, height: size }}
          className="rounded-2xl bg-[#0F2557] text-white flex items-center justify-center shadow-sm"
        >
          <ShieldCheck className="w-6 h-6" />
        </div>
      );
  }
};

export const DriverWorkspace: React.FC<DriverWorkspaceProps> = ({
  user,
  profile,
  isOnline,
  initialPairCode = '',
  onSwitchToOwnerMode,
  onSignOut,
}) => {
  const [pairedVehicle, setPairedVehicle] = useState<Vehicle | null>(null);
  const [loadingPairing, setLoadingPairing] = useState(true);
  const [subTab, setSubTab] = useState<'dashboard' | 'appearance' | 'permissions'>('dashboard');

  // Pairing input flow
  const [codeInput, setCodeInput] = useState(initialPairCode);
  const [lookedUpCode, setLookedUpCode] = useState<PairingCode | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);

  // Live GPS & Device Telemetry
  const [isTrackingActive, setIsTrackingActive] = useState(false);
  const [isTrackingPaused, setIsTrackingPaused] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<'READY' | 'ACTIVE' | 'WEAK' | 'DENIED' | 'UNAVAILABLE'>('READY');
  const [latestLocation, setLatestLocation] = useState<VehicleLocation | null>(null);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [isCharging, setIsCharging] = useState<boolean | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedLocation[]>(getOfflineLocationQueue);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [copiedSms, setCopiedSms] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // SOS & Destructive Confirmation
  const [sosConfirmOpen, setSosConfirmOpen] = useState(false);
  const [sosBusy, setSosBusy] = useState(false);
  const [sosFeedback, setSosFeedback] = useState<string | null>(null);
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);
  const [revokeConfirmOpen, setRevokeConfirmOpen] = useState(false);

  // Driver Appearance & Launcher Customization (persisted independently of tracking)
  const [appearance, setAppearance] = useState<DriverAppearancePrefs>(getDriverAppearance);

  // Refs for GPS watcher and active trip recording (never reset when theme changes!)
  const watchIdRef = useRef<number | null>(null);
  const nativeBgWatchRef = useRef<NativeBackgroundWatchHandle | null>(null);
  const lastUploadedAtRef = useRef<number>(0);
  const lastLocationRef = useRef<VehicleLocation | null>(null);
  const activeTripRef = useRef<{
    tripId: string;
    startTime: number;
    distanceKm: number;
    stopsCount: number;
    points: TripPoint[];
  } | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  };

  // Persist appearance & dynamically reflect launcher name in document.title
  useEffect(() => {
    saveDriverAppearance(appearance);
    const label = appearance.launcherName.trim() || 'NotePad';
    document.title = `${label} — Driver Mode`;
    return () => {
      document.title = 'NotePad — Multi-Vehicle Live Tracking & Delivery Alerts';
    };
  }, [appearance]);

  // Real Battery Status API (Chrome Android & supported browsers; honest "Unavailable" otherwise)
  useEffect(() => {
    let batteryObj: {
      level: number;
      charging: boolean;
      addEventListener: (ev: string, fn: () => void) => void;
      removeEventListener: (ev: string, fn: () => void) => void;
    } | null = null;

    const updateBattery = () => {
      if (!batteryObj) return;
      setBatteryLevel(Math.round(batteryObj.level * 100));
      setIsCharging(batteryObj.charging);
    };

    const nav = navigator as unknown as { getBattery?: () => Promise<typeof batteryObj> };
    if (typeof nav.getBattery === 'function') {
      void nav
        .getBattery()
        .then((bat) => {
          batteryObj = bat;
          updateBattery();
          bat?.addEventListener('levelchange', updateBattery);
          bat?.addEventListener('chargingchange', updateBattery);
        })
        .catch(() => {
          setBatteryLevel(null);
        });
    }

    return () => {
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', updateBattery);
        batteryObj.removeEventListener('chargingchange', updateBattery);
      }
    };
  }, []);

  // Subscribe to the vehicle paired with this driver's UID (STRICT: never reads destinations or owner notifications)
  const uid = user.uid;
  useEffect(() => {
    if (!uid) return;
    setLoadingPairing(true);
    const q = query(
      collection(db, 'vehicles'),
      where('driverId', '==', uid),
      limit(5)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const paired = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
          .find((v) => v.pairingStatus === 'PAIRED') ?? null;
        setPairedVehicle(paired);
        savePairedVehicleHint(paired?.id ?? null);
        setLoadingPairing(false);
      },
      (err) => {
        setLoadingPairing(false);
        handleFirestoreError(err, OperationType.LIST, 'vehicles');
      }
    );
    return unsub;
  }, [uid]);

  // Synchronize queued offline GPS points automatically when internet returns
  const syncOfflineQueueNow = async () => {
    const queue = getOfflineLocationQueue();
    if (!isOnline || !pairedVehicle || queue.length === 0) return;
    setSyncingQueue(true);
    try {
      const relevant = queue
        .filter((q) => q.vehicleId === pairedVehicle.id)
        .sort((a, b) => a.location.timestamp - b.location.timestamp);

      if (relevant.length > 0) {
        const newest = relevant[relevant.length - 1];
        await pushDriverTelemetry({
          vehicleId: pairedVehicle.id,
          location: { ...newest.location, source: 'STORED_OFFLINE' },
          health: {
            batteryLevel,
            isCharging,
            gpsStatus,
            internetStatus: 'ONLINE',
            smsAvailable: true,
            lastHeartbeatAt: Date.now(),
          },
        });

        // Append buffered points to active trip if one is running
        if (activeTripRef.current) {
          for (const item of relevant) {
            const prevPt = activeTripRef.current.points[activeTripRef.current.points.length - 1];
            if (prevPt) {
              activeTripRef.current.distanceKm += haversineDistanceKm(
                prevPt.lat,
                prevPt.lng,
                item.location.lat,
                item.location.lng
              );
            }
            activeTripRef.current.points.push({
              lat: item.location.lat,
              lng: item.location.lng,
              ts: item.location.timestamp,
              speed: item.location.speed ?? null,
              accuracy: item.location.accuracy,
            });
          }
          await updateActiveTrip({
            vehicleId: pairedVehicle.id,
            tripId: activeTripRef.current.tripId,
            points: activeTripRef.current.points,
            distanceKm: activeTripRef.current.distanceKm,
            durationSec: (Date.now() - activeTripRef.current.startTime) / 1000,
            stopsCount: activeTripRef.current.stopsCount,
            communicationMethod: 'Synced after Offline',
          });
        }

        const remaining = removeOfflineLocationsByIds(relevant.map((r) => r.id));
        setOfflineQueue(remaining);
        setLastSyncAt(Date.now());
        showToast(`Synchronized ${relevant.length} buffered offline location record(s).`);
      }
    } catch (err) {
      console.error('Offline sync failed:', err);
    } finally {
      setSyncingQueue(false);
    }
  };

  useEffect(() => {
    if (isOnline && pairedVehicle && offlineQueue.length > 0) {
      void syncOfflineQueueNow();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, pairedVehicle?.id]);

  // Stop geolocation watcher helper (clears both web and native Android background watchers)
  const clearGpsWatch = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (nativeBgWatchRef.current) {
      const handle = nativeBgWatchRef.current;
      nativeBgWatchRef.current = null;
      void stopNativeBackgroundLocationWatch(handle);
    }
  };

  useEffect(() => {
    return () => clearGpsWatch();
  }, []);

  // Shared incoming GPS coordinate pipeline (used by both native Android background service and web geolocation)
  const processIncomingLocation = (vehicle: Vehicle, nextLoc: VehicleLocation) => {
    const now = Date.now();
    const minIntervalMs = Math.max(5000, (vehicle.updateIntervalSec || 30) * 1000);

    if (isImplausibleGpsJump(lastLocationRef.current, nextLoc)) {
      return;
    }

    setLatestLocation(nextLoc);
    setGpsStatus(nextLoc.accuracy > 120 ? 'WEAK' : 'ACTIVE');
    setGpsError(null);

    // Adaptive interval throttling (moving vs stationary)
    const elapsed = now - lastUploadedAtRef.current;
    const movedKm = lastLocationRef.current
      ? haversineDistanceKm(
          lastLocationRef.current.lat,
          lastLocationRef.current.lng,
          nextLoc.lat,
          nextLoc.lng
        )
      : 999;

    const shouldTransmit =
      lastUploadedAtRef.current === 0 ||
      elapsed >= minIntervalMs ||
      (movedKm >= 0.05 && elapsed >= Math.min(minIntervalMs, 10_000));

    if (!shouldTransmit) return;
    lastUploadedAtRef.current = now;
    lastLocationRef.current = nextLoc;

    if (navigator.onLine) {
      void pushDriverTelemetry({
        vehicleId: vehicle.id,
        location: nextLoc,
        health: {
          batteryLevel,
          isCharging,
          gpsStatus: nextLoc.accuracy > 120 ? 'WEAK' : 'ACTIVE',
          internetStatus: 'ONLINE',
          smsAvailable: true,
          lastHeartbeatAt: now,
        },
      })
        .then(() => setLastSyncAt(now))
        .catch(() => {
          const updated = enqueueOfflineLocation({
            id: `q_${now}_${Math.random().toString(36).slice(2, 6)}`,
            vehicleId: vehicle.id,
            location: { ...nextLoc, source: 'STORED_OFFLINE' },
            batteryLevel,
            queuedAt: now,
          });
          setOfflineQueue(updated);
        });

      if (activeTripRef.current) {
        const trip = activeTripRef.current;
        const prevPt = trip.points[trip.points.length - 1];
        if (prevPt) {
          const segKm = haversineDistanceKm(prevPt.lat, prevPt.lng, nextLoc.lat, nextLoc.lng);
          if (segKm >= 0.015) {
            trip.distanceKm += segKm;
          } else if (nextLoc.speed != null && nextLoc.speed < 2) {
            trip.stopsCount += 1;
          }
        }
        trip.points = [
          ...trip.points,
          {
            lat: nextLoc.lat,
            lng: nextLoc.lng,
            ts: nextLoc.timestamp,
            speed: nextLoc.speed ?? null,
            accuracy: nextLoc.accuracy,
          },
        ].slice(-150);

        void updateActiveTrip({
          vehicleId: vehicle.id,
          tripId: trip.tripId,
          points: trip.points,
          distanceKm: trip.distanceKm,
          durationSec: (now - trip.startTime) / 1000,
          stopsCount: trip.stopsCount,
          communicationMethod: 'Firebase Internet',
        });
      }
    } else {
      // Offline: store locally for automatic sync once connectivity returns
      const updated = enqueueOfflineLocation({
        id: `q_${now}_${Math.random().toString(36).slice(2, 6)}`,
        vehicleId: vehicle.id,
        location: { ...nextLoc, source: 'STORED_OFFLINE' },
        batteryLevel,
        queuedAt: now,
      });
      setOfflineQueue(updated);
    }
  };

  // Live GPS Telemetry Engine (Strictly controlled by driver consent)
  const beginGpsWatch = async (vehicle: Vehicle, resumeExistingTrip: boolean) => {
    const runningNativeAndroid = isNativeAndroid();

    if (runningNativeAndroid) {
      const perm = await checkAndRequestNativeLocationPermissions();
      if (!perm.granted) {
        setGpsStatus('DENIED');
        setGpsError(perm.message || 'Location permission denied.');
        return;
      }
    } else if (!navigator.geolocation) {
      setGpsStatus('UNAVAILABLE');
      setGpsError('Geolocation API is unavailable on this device/browser.');
      return;
    }

    setGpsError(null);
    setIsTrackingActive(true);
    setIsTrackingPaused(false);
    setGpsStatus('ACTIVE');

    if (isOnline) {
      await pushDriverTelemetry({
        vehicleId: vehicle.id,
        driverControlState: 'ACTIVE',
        trackingStatus: 'LIVE',
        health: {
          batteryLevel,
          isCharging,
          gpsStatus: 'ACTIVE',
          internetStatus: 'ONLINE',
          smsAvailable: true,
          lastHeartbeatAt: Date.now(),
        },
      });

      if (!resumeExistingTrip || !activeTripRef.current) {
        const tripId = await startVehicleTrip({
          vehicle,
          driverId: uid,
          driverName: profile?.displayName || user.displayName || 'Driver',
          communicationMethod: 'Firebase Internet',
        });
        activeTripRef.current = {
          tripId,
          startTime: Date.now(),
          distanceKm: 0,
          stopsCount: 0,
          points: [],
        };
      }
    }

    clearGpsWatch();

    if (runningNativeAndroid) {
      try {
        nativeBgWatchRef.current = await startNativeBackgroundLocationWatch({
          vehicleName: vehicle.displayName,
          distanceFilterMeters: 15,
          onLocation: (nextLoc) => processIncomingLocation(vehicle, nextLoc),
          onError: (code, msg) => {
            if (code === 'NOT_AUTHORIZED') {
              setGpsStatus('DENIED');
              setGpsError('Background location permission denied. Enable "Allow all the time" in Android Settings.');
              clearGpsWatch();
              setIsTrackingActive(false);
            } else {
              setGpsStatus('UNAVAILABLE');
              setGpsError(`Native GPS signal unavailable: ${msg}`);
            }
          },
        });
        return;
      } catch (err: unknown) {
        console.warn('Native background geolocation failed, falling back to foreground geolocation:', err);
      }
    }

    if (!navigator.geolocation) {
      setGpsStatus('UNAVAILABLE');
      setGpsError('Geolocation API is unavailable on this device/browser.');
      return;
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        const speedKmh =
          pos.coords.speed != null && !Number.isNaN(pos.coords.speed)
            ? Math.max(0, pos.coords.speed * 3.6)
            : null;
        const source: VehicleLocation['source'] =
          pos.coords.accuracy > 100 ? 'NETWORK_APPROX' : 'GPS_LIVE';

        const nextLoc: VehicleLocation = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: speedKmh,
          bearing:
            pos.coords.heading != null && !Number.isNaN(pos.coords.heading)
              ? pos.coords.heading
              : null,
          timestamp: pos.timestamp || now,
          source,
        };
        processIncomingLocation(vehicle, nextLoc);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('DENIED');
          setGpsError('Location permission denied. Enable GPS access in browser/phone settings.');
          clearGpsWatch();
          setIsTrackingActive(false);
        } else {
          setGpsStatus('UNAVAILABLE');
          setGpsError(`GPS signal unavailable: ${err.message}`);
        }
        if (navigator.onLine) {
          void pushDriverTelemetry({
            vehicleId: vehicle.id,
            health: {
              batteryLevel,
              isCharging,
              gpsStatus: err.code === err.PERMISSION_DENIED ? 'DENIED' : 'UNAVAILABLE',
              internetStatus: 'ONLINE',
              smsAvailable: true,
              lastHeartbeatAt: Date.now(),
            },
          });
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 10000,
        timeout: 20000,
      }
    );
  };

  const handlePauseTracking = async () => {
    if (!pairedVehicle) return;
    clearGpsWatch();
    setIsTrackingActive(false);
    setIsTrackingPaused(true);
    if (isOnline) {
      await pushDriverTelemetry({
        vehicleId: pairedVehicle.id,
        driverControlState: 'PAUSED',
        trackingStatus: 'PAUSED',
      });
    }
    showToast('Location sharing paused. Pairing and trip history preserved.');
  };

  const handleStopTrackingConfirmed = async () => {
    if (!pairedVehicle) return;
    clearGpsWatch();
    setIsTrackingActive(false);
    setIsTrackingPaused(false);
    if (isOnline) {
      await pushDriverTelemetry({
        vehicleId: pairedVehicle.id,
        driverControlState: 'STOPPED',
        trackingStatus: 'STOPPED',
      });
      if (activeTripRef.current) {
        const trip = activeTripRef.current;
        await updateActiveTrip({
          vehicleId: pairedVehicle.id,
          tripId: trip.tripId,
          points: trip.points,
          distanceKm: trip.distanceKm,
          durationSec: (Date.now() - trip.startTime) / 1000,
          stopsCount: trip.stopsCount,
          status: 'COMPLETED',
          endTime: Date.now(),
        });
        activeTripRef.current = null;
      }
    }
    setStopConfirmOpen(false);
    showToast('Tracking session ended.');
  };

  const handleRevokePairingConfirmed = async () => {
    if (!pairedVehicle) return;
    clearGpsWatch();
    setIsTrackingActive(false);
    setIsTrackingPaused(false);
    if (isOnline) {
      await pushDriverTelemetry({
        vehicleId: pairedVehicle.id,
        driverControlState: 'REVOKED',
        trackingStatus: 'STOPPED',
        pairingStatus: 'REVOKED',
      });
    }
    savePairedVehicleHint(null);
    setRevokeConfirmOpen(false);
    showToast('Location sharing revoked and device unpaired.');
  };

  // Pairing Code Lookup & Claim
  const handleLookupCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairingError(null);
    setLookedUpCode(null);
    if (!codeInput.trim()) return;
    setPairingBusy(true);
    try {
      const found = await lookupPairingCode(codeInput);
      if (!found) {
        setPairingError('Pairing code not found. Check the code with the vehicle owner.');
      } else if (found.used) {
        setPairingError('This pairing code has already been redeemed.');
      } else if (found.expiresAt <= Date.now()) {
        setPairingError('This pairing code has expired. Ask the owner to generate a new code.');
      } else {
        setLookedUpCode(found);
      }
    } catch (err: unknown) {
      setPairingError(getFriendlyErrorMessage(err, 'Unable to verify pairing code.'));
    } finally {
      setPairingBusy(false);
    }
  };

  const handleConfirmPairing = async () => {
    if (!lookedUpCode || !consentChecked) return;
    setPairingBusy(true);
    setPairingError(null);
    try {
      await claimPairingCodeAtomic({
        pairingCode: lookedUpCode,
        driverUid: uid,
        driverName: profile?.displayName || user.displayName || 'Driver',
        driverPhone: profile?.phone || '',
      });
      setLookedUpCode(null);
      setCodeInput('');
      setConsentChecked(false);
      showToast(`Paired securely with ${lookedUpCode.vehicleName}.`);
    } catch (err: unknown) {
      setPairingError(
        getFriendlyErrorMessage(
          err,
          'Unable to complete pairing. Check that the code is valid, unused, and unexpired.'
        )
      );
    } finally {
      setPairingBusy(false);
    }
  };

  // Emergency SOS Trigger (never dials emergency services automatically)
  const handleTriggerSos = async () => {
    if (!pairedVehicle) return;
    setSosBusy(true);
    setSosFeedback(null);
    const coordStr = latestLocation
      ? `${latestLocation.lat.toFixed(5)}, ${latestLocation.lng.toFixed(5)} (±${Math.round(latestLocation.accuracy)}m)`
      : 'Coordinates unavailable';
    const batStr = batteryLevel != null ? `${batteryLevel}%` : 'Unknown';
    const sosMsg = `EMERGENCY SOS from ${pairedVehicle.displayName} (${profile?.displayName || user.displayName || 'Driver'}). Location: ${coordStr}. Battery: ${batStr}. Time: ${new Date().toLocaleTimeString()}.`;

    try {
      if (isOnline) {
        await createNotification({
          ownerId: pairedVehicle.ownerId,
          vehicleId: pairedVehicle.id,
          vehicleName: pairedVehicle.displayName,
          type: 'SOS',
          message: sosMsg,
          channel: 'PUSH',
          deliveryStatus: 'SUBMITTED',
        });
        setSosFeedback(
          'Emergency SOS alert submitted to the vehicle owner via Firebase. You can also send an SMS below if needed.'
        );
      } else {
        setSosFeedback(
          'Internet is offline. Use the SMS Fallback button below to send your SOS coordinates directly to the owner.'
        );
      }
    } catch {
      setSosFeedback(
        'Could not reach server. Please use the SMS Fallback button below immediately.'
      );
    } finally {
      setSosBusy(false);
      setSosConfirmOpen(false);
    }
  };

  const theme = THEME_CONFIGS[appearance.theme] || THEME_CONFIGS.standard;
  const schedInfo = isWithinSchedule(pairedVehicle?.schedule);
  const ownerHasReconnectPing = Boolean(
    pairedVehicle?.reconnectRequestedAt &&
      Date.now() - pairedVehicle.reconnectRequestedAt < 120_000 &&
      !isTrackingActive
  );

  const smsPayload =
    pairedVehicle && latestLocation
      ? buildSmsLocationPayload(pairedVehicle.id, latestLocation)
      : null;

  return (
    <div className={`min-h-dvh flex flex-col transition-colors ${theme.pageBg} ${theme.fontClass}`}>
      {/* Driver Top App Bar (Below Android Status Bar) */}
      <header
        className={`sticky top-0 z-30 pt-safe px-safe border-b backdrop-blur-md ${theme.cardBg}`}
      >
        <div className="h-14 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <LauncherIconPreview iconId={appearance.launcherIcon} size={32} />
            <div className="min-w-0">
              <div className={`text-sm font-extrabold truncate ${theme.textPrimary}`}>
                {appearance.launcherName || 'NotePad'}
              </div>
              <div className={`text-[10px] truncate ${theme.textMuted}`}>
                NotePad · Driver Mode
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onSwitchToOwnerMode}
              className={`min-h-[36px] rounded-xl border px-2.5 sm:px-3 py-1 text-xs font-semibold whitespace-nowrap ${theme.cardBg} ${theme.textPrimary}`}
            >
              Owner Mode
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl border ${theme.cardBg} ${theme.textMuted}`}
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Active Location Sharing Transparency Banner (Always Visible When Active) */}
      {isTrackingActive && pairedVehicle && (
        <div className="bg-emerald-600 text-white px-4 py-2 text-xs font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            NotePad: Live GPS sharing active for {pairedVehicle.displayName} (One-way to owner)
          </span>
          <button
            type="button"
            onClick={() => void handlePauseTracking()}
            className="underline whitespace-nowrap"
          >
            Pause
          </button>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-[calc(1.25rem+var(--app-safe-bottom))] right-4 left-4 sm:left-auto z-40 sm:max-w-sm rounded-xl bg-slate-900 text-white px-4 py-3 text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}

      <main className="flex-1 w-full max-w-4xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-6 pb-[calc(2.5rem+var(--app-safe-bottom))]">
        {/* Driver Sub-Navigation */}
        <div className="flex items-center gap-2 overflow-x-auto scroll-x-touch">
          {(
            [
              { id: 'dashboard', label: 'Tracking Dashboard', icon: Navigation },
              { id: 'appearance', label: 'Appearance & Launcher', icon: Palette },
              { id: 'permissions', label: 'Permissions & Privacy', icon: ShieldCheck },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[42px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active ? theme.accentBtn : `border ${theme.cardBg} ${theme.textMuted}`
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* ================================================================= */}
        {/* SUB-TAB 1: DRIVER DASHBOARD & PAIRING                             */}
        {/* ================================================================= */}
        {subTab === 'dashboard' && (
          <>
            {loadingPairing ? (
              <div className={`rounded-2xl border p-8 text-center text-sm ${theme.cardBg} ${theme.textMuted}`}>
                Checking persistent vehicle pairing...
              </div>
            ) : !pairedVehicle ? (
              /* First-Time Pairing Screen */
              <div className={`rounded-2xl border p-6 sm:p-7 space-y-5 ${theme.cardBg}`}>
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-[#0F2557] text-white flex items-center justify-center shrink-0">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div>
                    <h1 className={`text-xl font-bold ${theme.textPrimary}`}>
                      Pair This Smartphone to a Vehicle
                    </h1>
                    <p className={`text-xs ${theme.textMuted}`}>
                      Enter the time-limited pairing code provided by the vehicle owner.
                    </p>
                  </div>
                </div>

                <form onSubmit={(e) => void handleLookupCode(e)} className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    required
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                    placeholder="SVT-7K9P2M"
                    className="flex-1 min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 font-mono text-base tracking-widest uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
                  />
                  <button
                    type="submit"
                    disabled={pairingBusy}
                    className={`min-h-[46px] rounded-xl px-6 text-sm font-semibold whitespace-nowrap disabled:opacity-60 ${theme.accentBtn}`}
                  >
                    {pairingBusy ? 'Verifying...' : 'Verify Code'}
                  </button>
                </form>

                {pairingError && (
                  <div className="rounded-xl border border-red-300 bg-red-50 text-red-700 px-4 py-3 text-xs">
                    {pairingError}
                  </div>
                )}

                {lookedUpCode && (
                  <div className="rounded-2xl border border-emerald-300 bg-emerald-50/70 text-slate-900 p-5 space-y-4">
                    <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                      <CheckCircle2 className="w-5 h-5" />
                      Valid Pairing Code Verified
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-slate-500">Assigned Vehicle:</span>{' '}
                        <strong>{lookedUpCode.vehicleName}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">Vehicle Owner:</span>{' '}
                        <strong>{lookedUpCode.ownerName}</strong>
                      </div>
                    </div>
                    <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={consentChecked}
                        onChange={(e) => setConsentChecked(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                      <span>
                        I explicitly consent to share this device&apos;s GPS coordinates strictly one-way with <strong>{lookedUpCode.ownerName}</strong> while tracking is active. I understand I can pause, stop, or revoke sharing anytime.
                      </span>
                    </label>
                    <button
                      type="button"
                      disabled={!consentChecked || pairingBusy}
                      onClick={() => void handleConfirmPairing()}
                      className="w-full min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50"
                    >
                      {pairingBusy ? 'Completing Pairing...' : `Authorize & Pair ${lookedUpCode.vehicleName}`}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Genuine Smart Vehicle Tracker Driver Dashboard */
              <div className="space-y-5">
                {ownerHasReconnectPing && (
                  <div className="rounded-2xl border border-blue-300 bg-blue-50 text-blue-950 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs">
                      <strong>Owner requested connection check</strong> for {pairedVehicle.displayName}. Tap Start Tracking when ready to share live GPS.
                    </div>
                    <button
                      type="button"
                      onClick={() => void beginGpsWatch(pairedVehicle, false)}
                      className="min-h-[38px] rounded-xl bg-[#0F2557] px-4 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      Start Sharing Now
                    </button>
                  </div>
                )}

                {sosFeedback && (
                  <div className="rounded-2xl border border-red-300 bg-red-50 text-red-900 p-4 text-xs font-medium">
                    {sosFeedback}
                  </div>
                )}

                {/* Vehicle Identity & Primary Tracking Controls */}
                <div className={`rounded-2xl border p-6 space-y-5 ${theme.cardBg}`}>
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div>
                      <div className={`text-xs font-semibold ${theme.textMuted}`}>
                        Assigned Vehicle · Persistent Pairing Active
                      </div>
                      <h1 className={`mt-1 text-2xl font-extrabold ${theme.textPrimary}`}>
                        {pairedVehicle.displayName}
                      </h1>
                      <p className={`mt-1 text-xs ${theme.textMuted}`}>
                        Owner SMS Contact: {pairedVehicle.ownerPhone || 'Not configured'} · Upload
                        every {pairedVehicle.updateIntervalSec}s
                      </p>
                    </div>

                    <div className="text-left sm:text-right">
                      <div className={`text-xs ${theme.textMuted}`}>Tracking Status</div>
                      <div
                        className={`mt-0.5 text-base font-extrabold ${
                          isTrackingActive
                            ? 'text-emerald-600'
                            : isTrackingPaused
                              ? 'text-amber-600'
                              : 'text-red-600'
                        }`}
                      >
                        {isTrackingActive
                          ? 'LIVE SHARING'
                          : isTrackingPaused
                            ? 'PAUSED'
                            : 'STOPPED'}
                      </div>
                    </div>
                  </div>

                  {gpsError && (
                    <div className="rounded-xl border border-red-300 bg-red-50 text-red-700 px-4 py-3 text-xs">
                      {gpsError}
                    </div>
                  )}

                  {/* Start / Pause / Resume / Stop Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {!isTrackingActive && !isTrackingPaused && (
                      <button
                        type="button"
                        onClick={() => void beginGpsWatch(pairedVehicle, false)}
                        className="sm:col-span-2 min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition-colors"
                      >
                        <Play className="w-4 h-4" />
                        Start Tracking
                      </button>
                    )}

                    {isTrackingActive && (
                      <button
                        type="button"
                        onClick={() => void handlePauseTracking()}
                        className="min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold transition-colors"
                      >
                        <Pause className="w-4 h-4" />
                        Pause Tracking
                      </button>
                    )}

                    {isTrackingPaused && (
                      <button
                        type="button"
                        onClick={() => void beginGpsWatch(pairedVehicle, true)}
                        className="min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition-colors"
                      >
                        <Play className="w-4 h-4" />
                        Resume Tracking
                      </button>
                    )}

                    {(isTrackingActive || isTrackingPaused) && (
                      <button
                        type="button"
                        onClick={() => setStopConfirmOpen(true)}
                        className="min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold transition-colors"
                      >
                        <Square className="w-4 h-4" />
                        Stop Tracking
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setSosConfirmOpen(true)}
                      className="min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-red-600 text-red-600 hover:bg-red-600 hover:text-white text-sm font-extrabold transition-colors"
                    >
                      <AlertOctagon className="w-5 h-5" />
                      Emergency SOS
                    </button>
                  </div>
                </div>

                {/* Device Health & Telemetry Grid */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className={`rounded-2xl border p-4 ${theme.cardBg}`}>
                    <div className={`flex items-center gap-1.5 text-xs ${theme.textMuted}`}>
                      <Signal className="w-3.5 h-3.5" />
                      GPS Status
                    </div>
                    <div className={`mt-1 text-base font-bold ${theme.textPrimary}`}>
                      {gpsStatus}
                    </div>
                    <div className={`font-mono text-[11px] tabular-nums ${theme.textMuted}`}>
                      {latestLocation ? `±${Math.round(latestLocation.accuracy)} m` : 'No fix yet'}
                    </div>
                  </div>

                  <div className={`rounded-2xl border p-4 ${theme.cardBg}`}>
                    <div className={`flex items-center gap-1.5 text-xs ${theme.textMuted}`}>
                      {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                      Internet
                    </div>
                    <div
                      className={`mt-1 text-base font-bold ${
                        isOnline ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    >
                      {isOnline ? 'Online (Firebase)' : 'Offline (Buffered)'}
                    </div>
                    <div className={`text-[11px] ${theme.textMuted}`}>
                      {lastSyncAt ? `Synced ${formatRelativeTime(lastSyncAt)}` : 'Waiting for upload'}
                    </div>
                  </div>

                  <div className={`rounded-2xl border p-4 ${theme.cardBg}`}>
                    <div className={`flex items-center gap-1.5 text-xs ${theme.textMuted}`}>
                      <Battery className="w-3.5 h-3.5" />
                      Battery
                    </div>
                    <div className={`mt-1 font-mono text-base font-bold tabular-nums ${theme.textPrimary}`}>
                      {batteryLevel != null ? `${batteryLevel}%` : 'Unavailable'}
                    </div>
                    <div className={`text-[11px] ${theme.textMuted}`}>
                      {isCharging ? 'Charging' : 'Device reported'}
                    </div>
                  </div>

                  <div className={`rounded-2xl border p-4 ${theme.cardBg}`}>
                    <div className={`flex items-center gap-1.5 text-xs ${theme.textMuted}`}>
                      <CalendarClock className="w-3.5 h-3.5" />
                      Schedule
                    </div>
                    <div className={`mt-1 text-sm font-bold ${theme.textPrimary}`}>
                      {schedInfo.activeNow ? 'Active Window' : 'Outside Hours'}
                    </div>
                    <div className={`text-[11px] truncate ${theme.textMuted}`}>
                      {schedInfo.summary}
                    </div>
                  </div>
                </div>

                {/* Latest GPS Fix, Offline Queue & SMS Fallback */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className={`rounded-2xl border p-5 space-y-3 ${theme.cardBg}`}>
                    <div className="flex items-center justify-between">
                      <h2 className={`text-sm font-bold ${theme.textPrimary}`}>
                        Latest Device Fix &amp; Offline Buffer
                      </h2>
                      <span className={`font-mono text-xs tabular-nums ${theme.textMuted}`}>
                        Queued: {offlineQueue.length}
                      </span>
                    </div>

                    <div className={`font-mono text-xs space-y-1 tabular-nums ${theme.textMuted}`}>
                      <div>
                        Coordinates:{' '}
                        <strong className={theme.textPrimary}>
                          {latestLocation
                            ? `${latestLocation.lat.toFixed(6)}, ${latestLocation.lng.toFixed(6)}`
                            : 'Start tracking to capture real GPS'}
                        </strong>
                      </div>
                      <div>
                        Speed:{' '}
                        {latestLocation?.speed != null
                          ? `${Math.round(latestLocation.speed)} km/h`
                          : '—'}{' '}
                        · Source: {formatLocationSource(latestLocation?.source)}
                      </div>
                      <div>
                        Last fix: {formatRelativeTime(latestLocation?.timestamp)}
                      </div>
                    </div>

                    {offlineQueue.length > 0 && (
                      <button
                        type="button"
                        disabled={!isOnline || syncingQueue}
                        onClick={() => void syncOfflineQueueNow()}
                        className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50 ${theme.accentBtn}`}
                      >
                        <CloudUpload className="w-4 h-4" />
                        {syncingQueue
                          ? 'Synchronizing...'
                          : `Sync ${offlineQueue.length} Stored Record(s)`}
                      </button>
                    )}
                  </div>

                  <div className={`rounded-2xl border p-5 space-y-3 ${theme.cardBg}`}>
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-[#0F2557]" />
                      <h2 className={`text-sm font-bold ${theme.textPrimary}`}>
                        Offline SMS Location Fallback
                      </h2>
                    </div>
                    <p className={`text-xs leading-relaxed ${theme.textMuted}`}>
                      When mobile internet is unavailable, send your current GPS coordinates via standard SMS to the owner&apos;s phone ({pairedVehicle.ownerPhone || 'not set'}). Recommended interval: {pairedVehicle.smsIntervalMin} min.
                    </p>

                    {smsPayload ? (
                      <>
                        <div className="rounded-xl bg-slate-100 text-slate-800 p-2.5 font-mono text-[11px] break-all">
                          {smsPayload}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <a
                            href={buildSmsComposeUri(pairedVehicle.ownerPhone || '', smsPayload)}
                            className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold ${theme.accentBtn}`}
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            Send via SMS App
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(smsPayload);
                              setCopiedSms(true);
                              setTimeout(() => setCopiedSms(false), 1800);
                            }}
                            className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold ${theme.cardBg} ${theme.textPrimary}`}
                          >
                            {copiedSms ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedSms ? 'Copied' : 'Copy SMS Text'}
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className={`text-xs italic ${theme.textMuted}`}>
                        Capture a GPS location first to generate an SMS location payload.
                      </p>
                    )}
                  </div>
                </div>

                {/* Quiet Operation & Revoke Pairing Footer */}
                <div className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${theme.cardBg}`}>
                  <p className={`text-xs ${theme.textMuted}`}>
                    Driver Mode never sends delivery, arrival, or distance notifications to this phone.
                  </p>
                  <button
                    type="button"
                    onClick={() => setRevokeConfirmOpen(true)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-red-300 px-3.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 whitespace-nowrap"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    Revoke &amp; Unpair Device
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* ================================================================= */}
        {/* SUB-TAB 2: DRIVER APPEARANCE, LAUNCHER NAME & ICON CUSTOMIZATION  */}
        {/* ================================================================= */}
        {subTab === 'appearance' && (
          <div className="space-y-6">
            <div className={`rounded-2xl border p-6 space-y-5 ${theme.cardBg}`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className={`text-lg font-bold ${theme.textPrimary}`}>
                    Driver Mode Appearance &amp; Launcher Customization
                  </h2>
                  <p className={`mt-1 text-xs leading-relaxed ${theme.textMuted}`}>
                    Personalize your Driver Mode theme, launcher display label, and original app icon. Changing appearance never interrupts active GPS tracking, pairing, or offline sync.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAppearance(DEFAULT_DRIVER_APPEARANCE);
                    showToast('Restored default Smart Vehicle appearance.');
                  }}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${theme.cardBg} ${theme.textPrimary}`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Default
                </button>
              </div>

              {/* Live Home-Screen Launcher Preview */}
              <div className="rounded-2xl border border-slate-200/80 bg-slate-900 text-white p-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex flex-col items-center gap-1.5">
                    <LauncherIconPreview iconId={appearance.launcherIcon} size={56} />
                    <span className="text-[11px] font-medium text-white max-w-[96px] truncate">
                      {appearance.launcherName || 'NotePad'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-300 space-y-1">
                    <div className="font-semibold text-white">Launcher Shortcut Preview</div>
                    <p>
                      Opening this shortcut always launches the genuine <strong>NotePad</strong> Driver Dashboard with accurate location-sharing status.
                    </p>
                  </div>
                </div>
              </div>

              {/* 6 Interface Themes */}
              <div>
                <div className={`text-xs font-bold mb-2.5 ${theme.textPrimary}`}>
                  Interface Theme
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(Object.keys(THEME_CONFIGS) as DriverThemeId[]).map((id) => {
                    const cfg = THEME_CONFIGS[id];
                    const active = appearance.theme === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setAppearance((prev) => ({ ...prev, theme: id }));
                          showToast(`Applied ${cfg.label} without interrupting tracking.`);
                        }}
                        className={`text-left rounded-xl border p-3.5 transition-colors ${
                          active
                            ? 'border-[#0F2557] ring-2 ring-[#0F2557]/30 bg-blue-50/40 text-slate-900'
                            : `${theme.cardBg}`
                        }`}
                      >
                        <div className="text-sm font-bold">{cfg.label}</div>
                        <div className={`mt-0.5 text-xs ${active ? 'text-slate-600' : theme.textMuted}`}>
                          {cfg.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Launcher Name */}
              <div className="space-y-2.5">
                <label className={`block text-xs font-bold ${theme.textPrimary}`}>
                  Launcher Display Name
                </label>
                <input
                  type="text"
                  maxLength={24}
                  value={appearance.launcherName}
                  onChange={(e) =>
                    setAppearance((prev) => ({ ...prev, launcherName: e.target.value }))
                  }
                  placeholder="Smart Vehicle"
                  className="w-full max-w-sm min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
                />
                <div className="flex flex-wrap gap-1.5">
                  {LAUNCHER_NAME_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setAppearance((prev) => ({ ...prev, launcherName: preset }))
                      }
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${theme.cardBg} ${theme.textPrimary}`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* 5 Original Launcher Icons */}
              <div>
                <div className={`text-xs font-bold mb-2.5 ${theme.textPrimary}`}>
                  Original App Icon
                </div>
                <div className="flex flex-wrap gap-3">
                  {(
                    [
                      ['shield-pin', 'Shield Pin'],
                      ['compass-route', 'Compass Route'],
                      ['fleet-radar', 'Fleet Radar'],
                      ['minimal-mono', 'Minimal Mono'],
                      ['vehicle-pulse', 'Navigation'],
                    ] as Array<[LauncherIconId, string]>
                  ).map(([iconId, label]) => {
                    const selected = appearance.launcherIcon === iconId;
                    return (
                      <button
                        key={iconId}
                        type="button"
                        onClick={() =>
                          setAppearance((prev) => ({ ...prev, launcherIcon: iconId }))
                        }
                        className={`flex flex-col items-center gap-1.5 rounded-xl border p-3 transition-colors ${
                          selected
                            ? 'border-[#0F2557] ring-2 ring-[#0F2557]/30'
                            : theme.cardBg
                        }`}
                      >
                        <LauncherIconPreview iconId={iconId} size={44} />
                        <span className={`text-[11px] font-semibold ${theme.textPrimary}`}>
                          {label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 text-slate-700 p-3.5 text-xs leading-relaxed">
                <strong>Truthful Identity &amp; Transparency Notice:</strong> Customizing the interface theme, display label, or icon never conceals this app&apos;s identity in Android Settings, browser permissions, or active location-sharing disclosures. On PWAs, home-screen launcher icons use the Web App Manifest icon when installed; native dynamic launcher switching requires Android Activity Aliases.
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* SUB-TAB 3: PERMISSIONS & TRANSPARENCY                             */}
        {/* ================================================================= */}
        {subTab === 'permissions' && (
          <div className={`rounded-2xl border p-6 space-y-4 ${theme.cardBg}`}>
            <h2 className={`text-lg font-bold ${theme.textPrimary}`}>
              Driver Permissions &amp; One-Way Privacy
            </h2>
            <div className={`space-y-3 text-xs leading-relaxed ${theme.textMuted}`}>
              <p>
                <strong className={theme.textPrimary}>Location (GPS / Network):</strong> Required only while you press Start or Resume Tracking so the authorized owner can view vehicle progress.
              </p>
              <p>
                <strong className={theme.textPrimary}>Strict One-Way Flow:</strong> Driver Mode uploads coordinates strictly to your assigned vehicle. You will never receive the owner&apos;s GPS location, destination alerts, or delivery notifications.
              </p>
              <p>
                <strong className={theme.textPrimary}>Background &amp; SMS Note:</strong> Keeping this installed PWA active in the foreground enables live GPS tracking and automatic offline queue sync. For locked-screen background tracking without browser suspension or automated carrier SMS sending, a native Android Foreground Service build is required.
              </p>
            </div>
          </div>
        )}
      </main>

      {/* Confirmations */}
      <ConfirmDialog
        open={stopConfirmOpen}
        title="Stop Active Tracking Session?"
        description="GPS collection and location sharing will stop immediately, and your current trip will be saved as Completed. Your vehicle pairing stays intact."
        confirmLabel="Stop Tracking"
        danger
        onConfirm={() => void handleStopTrackingConfirmed()}
        onCancel={() => setStopConfirmOpen(false)}
      />

      <ConfirmDialog
        open={revokeConfirmOpen}
        title="Revoke Sharing & Unpair Device?"
        description="This smartphone will stop sharing location and unlink from the vehicle. A new pairing code from the owner will be required to pair again."
        confirmLabel="Revoke Pairing"
        danger
        onConfirm={() => void handleRevokePairingConfirmed()}
        onCancel={() => setRevokeConfirmOpen(false)}
      />

      <ConfirmDialog
        open={sosConfirmOpen}
        title="Send Emergency SOS Alert?"
        description="This sends an urgent SOS alert with your latest available GPS coordinates, vehicle ID, timestamp, and battery level to the authorized vehicle owner. It does NOT automatically call emergency services."
        confirmLabel="Send Emergency SOS"
        danger
        busy={sosBusy}
        onConfirm={() => void handleTriggerSos()}
        onCancel={() => setSosConfirmOpen(false)}
      />
    </div>
  );
};
