import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  CheckCheck,
  HelpCircle,
  History,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  MapPin,
  MessageSquareText,
  Moon,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  QrCode,
  Radio,
  Settings,
  ShieldCheck,
  Square,
  Sun,
  Trash2,
  Truck,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {
  startOwnerAlarm,
  stopOwnerAlarm,
  unlockAlarmAudio,
  type AlarmUrgency,
} from '../../lib/alarmAudio';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getFriendlyErrorMessage } from '../../lib/errors';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import {
  applyMasterControlToVehicles,
  createNotification,
  createVehicle,
  deleteNotification,
  deleteVehicle,
  markNotificationRead,
  requestOneTapConnectAndTrack,
  revokeVehiclePairing,
  updateVehicleDetails,
  updateVehicleOwnerMonitoring,
  updateVehicleTrackingState,
} from '../../lib/firestoreService';
import {
  computeVehicleStatus,
  evaluateGeofence,
  evaluateVehicleHealthAlerts,
  formatDistance,
  formatLocationSource,
  formatRelativeTime,
  getStatusDisplay,
  haversineDistanceKm,
} from '../../lib/geo';
import {
  cacheOwnerVehicles,
  cacheVehicleDestinations,
  getCachedOwnerVehicles,
  getCachedVehicleDestinations,
  getGeofenceStates,
  getHealthAlertStates,
  getOwnerGlobalMute,
  getOwnerMonitoringPaused,
  saveGeofenceState,
  saveHealthAlertState,
  saveOwnerGlobalMute,
  saveOwnerMonitoringPaused,
} from '../../lib/offlineStore';
import {
  ensureOwnerAlertNotificationChannel,
  isNativeAndroid,
  requestNativeNotificationPermissions,
  sendNativeLocalAlert,
} from '../../lib/nativeBridge';
import type {
  Destination,
  NotificationRecord,
  UserProfile,
  Vehicle,
} from '../../types/tracker';
import { ConfirmDialog } from '../ConfirmDialog';
import { LiveTrackingMap } from '../LiveTrackingMap';
import { PWAInstallButton } from '../PWAInstallButton';
import { DestinationsPanel } from './DestinationsPanel';
import { PairingModal } from './PairingModal';
import { SmsImportModal } from './SmsImportModal';
import {
  AuthorizedUsersView,
  ScheduleAndHealthView,
  TripReportsView,
} from './TripsAndUsersPanel';
import { VehicleFormModal } from './VehicleFormModal';

type OwnerTab =
  | 'overview'
  | 'map'
  | 'destinations'
  | 'health'
  | 'trips'
  | 'notifications'
  | 'users'
  | 'settings';

interface OwnerWorkspaceProps {
  user: User;
  profile: UserProfile | null;
  isOnline: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSwitchToDriverMode: () => void;
  onSignOut: () => void;
}

export const OwnerWorkspace: React.FC<OwnerWorkspaceProps> = ({
  user,
  profile,
  isOnline,
  darkMode,
  onToggleDarkMode,
  onSwitchToDriverMode,
  onSignOut,
}) => {
  const [activeTab, setActiveTab] = useState<OwnerTab>('overview');
  const [ownedVehicles, setOwnedVehicles] = useState<Vehicle[]>([]);
  const [adminVehicles, setAdminVehicles] = useState<Vehicle[]>([]);
  const [viewerVehicles, setViewerVehicles] = useState<Vehicle[]>([]);
  const [localVehicleOverrides, setLocalVehicleOverrides] = useState<
    Record<string, NonNullable<Vehicle['currentLocation']>>
  >({});
  const [loadingVehicles, setLoadingVehicles] = useState(true);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);

  const [destinationsByVehicle, setDestinationsByVehicle] = useState<
    Record<string, Destination[]>
  >({});
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [notificationsLoaded, setNotificationsLoaded] = useState(false);
  const [healthCheckTick, setHealthCheckTick] = useState(() => Date.now());
  const notificationsRef = useRef<NotificationRecord[]>([]);
  notificationsRef.current = notifications;

  const [globalMuted, setGlobalMuted] = useState(getOwnerGlobalMute);
  const [globalMonitoringPaused, setGlobalMonitoringPaused] = useState(
    getOwnerMonitoringPaused
  );
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'denied'
  );

  // Modals & Interactive States
  const [vehicleFormOpen, setVehicleFormOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [pairingVehicle, setPairingVehicle] = useState<Vehicle | null>(null);
  const [smsImportOpen, setSmsImportOpen] = useState(false);
  const [pickDestinationMode, setPickDestinationMode] = useState(false);
  const [pickedCoords, setPickedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [ownerPosition, setOwnerPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [activeAlarm, setActiveAlarm] = useState<{
    vehicleId: string;
    vehicleName: string;
    destinationName?: string;
    type: AlarmUrgency;
    message: string;
    distanceKm?: number | null;
    triggeredAt: number;
  } | null>(null);

  useBodyScrollLock(Boolean(activeAlarm));

  const dismissOwnerAlarm = () => {
    stopOwnerAlarm();
    setActiveAlarm(null);
  };

  const triggerOwnerAlarm = (alarm: {
    vehicleId: string;
    vehicleName: string;
    destinationName?: string;
    type: AlarmUrgency;
    message: string;
    distanceKm?: number | null;
  }) => {
    setActiveAlarm({ ...alarm, triggeredAt: Date.now() });
    if (!globalMuted) {
      startOwnerAlarm(alarm.type);
    }
  };

  // Unlock mobile Web Audio on the owner's first tap + initialize Android alert channel on native builds
  useEffect(() => {
    if (isNativeAndroid()) {
      void ensureOwnerAlertNotificationChannel();
      void requestNativeNotificationPermissions();
    }
    const handleUnlock = () => unlockAlarmAudio();
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    window.addEventListener('keydown', handleUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('keydown', handleUnlock);
      stopOwnerAlarm();
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  };

  // Merge owned + admin + viewer vehicles without duplicates, plus cached fallback when offline
  const vehicles = useMemo(() => {
    const byId: Record<string, Vehicle> = {};
    const base = isOnline
      ? [...ownedVehicles, ...adminVehicles, ...viewerVehicles]
      : getCachedOwnerVehicles();

    for (const v of base) {
      byId[v.id] = localVehicleOverrides[v.id]
        ? { ...v, currentLocation: localVehicleOverrides[v.id] }
        : v;
    }
    return Object.values(byId).sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [ownedVehicles, adminVehicles, viewerVehicles, isOnline, localVehicleOverrides]);

  useEffect(() => {
    if (vehicles.length > 0 && isOnline) {
      cacheOwnerVehicles(vehicles);
    }
  }, [vehicles, isOnline]);

  useEffect(() => {
    if (!selectedVehicleId && vehicles.length > 0) {
      setSelectedVehicleId(vehicles[0].id);
    } else if (selectedVehicleId && !vehicles.some((v) => v.id === selectedVehicleId)) {
      setSelectedVehicleId(vehicles[0]?.id ?? null);
    }
  }, [vehicles, selectedVehicleId]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0] ?? null,
    [vehicles, selectedVehicleId]
  );

  // Real-time Firestore subscriptions for Owner, Admin, and Viewer vehicles
  const uid = user.uid;
  useEffect(() => {
    if (!uid) return;
    setLoadingVehicles(true);

    const unsubOwned = onSnapshot(
      query(collection(db, 'vehicles'), where('ownerId', '==', uid), limit(50)),
      (snap) => {
        setOwnedVehicles(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
        );
        setLoadingVehicles(false);
      },
      (err) => {
        setLoadingVehicles(false);
        handleFirestoreError(err, OperationType.LIST, 'vehicles');
      }
    );

    const unsubAdmin = onSnapshot(
      query(
        collection(db, 'vehicles'),
        where('authorizedAdminUids', 'array-contains', uid),
        limit(30)
      ),
      (snap) => {
        setAdminVehicles(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'vehicles')
    );

    const unsubViewer = onSnapshot(
      query(
        collection(db, 'vehicles'),
        where('authorizedViewerUids', 'array-contains', uid),
        limit(30)
      ),
      (snap) => {
        setViewerVehicles(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'vehicles')
    );

    return () => {
      unsubOwned();
      unsubAdmin();
      unsubViewer();
    };
  }, [uid]);

  // Subscribe to destinations for ALL monitored vehicles so alarms fire for every vehicle simultaneously
  const fleetIdsKey = useMemo(
    () => vehicles.slice(0, 25).map((v) => v.id).join(','),
    [vehicles]
  );
  useEffect(() => {
    if (!fleetIdsKey) return;
    const ids = fleetIdsKey.split(',').filter(Boolean);
    if (!isOnline) {
      const next: Record<string, Destination[]> = {};
      for (const id of ids) {
        next[id] = getCachedVehicleDestinations(id);
      }
      setDestinationsByVehicle((prev) => ({ ...prev, ...next }));
      return;
    }

    const unsubs = ids.map((vehId) => {
      const path = `vehicles/${vehId}/destinations`;
      return onSnapshot(
        query(collection(db, 'vehicles', vehId, 'destinations'), limit(50)),
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Destination, 'id'>),
          }));
          setDestinationsByVehicle((prev) => ({ ...prev, [vehId]: list }));
          cacheVehicleDestinations(vehId, list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, path)
      );
    });

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [fleetIdsKey, isOnline]);

  // Subscribe to owner's notifications (sorted client-side to avoid requiring custom composite indexes)
  const seenNotifIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!uid) return;
    seenNotifIdsRef.current = null;
    setNotificationsLoaded(false);
    const unsub = onSnapshot(
      query(collection(db, 'notifications'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<NotificationRecord, 'id'>),
          }))
          .sort((a, b) => {
            const ta = a.createdAt && typeof a.createdAt.toMillis === 'function' ? a.createdAt.toMillis() : 0;
            const tb = b.createdAt && typeof b.createdAt.toMillis === 'function' ? b.createdAt.toMillis() : 0;
            return tb - ta;
          });

        if (seenNotifIdsRef.current === null) {
          seenNotifIdsRef.current = new Set(list.map((n) => n.id));
        } else {
          for (const n of list) {
            if (!seenNotifIdsRef.current.has(n.id)) {
              seenNotifIdsRef.current.add(n.id);
              if (n.type === 'SOS' && !n.read) {
                triggerOwnerAlarm({
                  vehicleId: n.vehicleId,
                  vehicleName: n.vehicleName,
                  type: 'SOS',
                  message: n.message,
                });
              }
            }
          }
        }

        setNotifications(list);
        setNotificationsLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );
    return unsub;
  }, [uid]);

  // Owner-side live geofence evaluator across ALL active vehicles (10km, 5km, 2km, 1km, custom radius, arrival)
  const lastEvaluatedTsRef = useRef<Record<string, number>>({});
  useEffect(() => {
    if (globalMonitoringPaused || vehicles.length === 0) return;

    const states = getGeofenceStates();

    for (const veh of vehicles) {
      if (!veh.currentLocation) continue;
      if (
        veh.trackingStatus === 'PAUSED' ||
        veh.trackingStatus === 'STOPPED' ||
        veh.trackingStatus === 'DISABLED' ||
        veh.ownerMonitoringPaused
      ) {
        continue;
      }

      const loc = veh.currentLocation;
      if (lastEvaluatedTsRef.current[veh.id] === loc.timestamp) continue;

      const dests = destinationsByVehicle[veh.id] || [];
      const activeDest =
        dests.find((d) => d.id === veh.activeDestinationId || d.isActive) ?? null;
      if (!activeDest) continue;

      lastEvaluatedTsRef.current[veh.id] = loc.timestamp;

      const { nextState, events } = evaluateGeofence(veh, activeDest, loc, states[veh.id]);
      saveGeofenceState(veh.id, nextState);

      if (events.length === 0) continue;

      events.forEach((ev) => {
        triggerOwnerAlarm({
          vehicleId: veh.id,
          vehicleName: veh.displayName,
          destinationName: activeDest.name,
          type: ev.type,
          message: ev.message,
          distanceKm: ev.distanceKm,
        });

        if (!globalMuted && veh.alertConfig?.pushEnabled !== false) {
          if (isNativeAndroid()) {
            void sendNativeLocalAlert({
              title: `Smart Vehicle Tracker — ${veh.displayName}`,
              body: ev.message,
            });
          } else if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(`NotePad — ${veh.displayName}`, {
              body: ev.message,
              icon: '/pwa-192x192.png',
            });
          }
        }
        if (veh.ownerId === uid && isOnline) {
          void createNotification({
            ownerId: uid,
            vehicleId: veh.id,
            vehicleName: veh.displayName,
            destinationName: activeDest.name,
            type: ev.type,
            message: ev.message,
            distanceKm: ev.distanceKm,
            channel: veh.alertConfig?.smsEnabled ? 'SMS' : 'PUSH',
            deliveryStatus: veh.alertConfig?.smsEnabled ? 'UNKNOWN' : 'LOCAL_DISPLAYED',
          });
        }
        showToast(ev.message);
      });
    }
  }, [
    vehicles,
    destinationsByVehicle,
    globalMonitoringPaused,
    globalMuted,
    uid,
    isOnline,
  ]);

  // Periodic wall-clock tick so >3 minute location staleness triggers promptly even with no new snapshots
  useEffect(() => {
    if (globalMonitoringPaused || vehicles.length === 0) return;
    const id = window.setInterval(() => {
      setHealthCheckTick(Date.now());
    }, 15_000);
    return () => window.clearInterval(id);
  }, [globalMonitoringPaused, vehicles.length]);

  // Owner-only Low Battery (<= 15%) and Connection Loss (stale > 3m or driver offline) evaluator
  useEffect(() => {
    if (globalMonitoringPaused || vehicles.length === 0) return;
    if (isOnline && !notificationsLoaded) return;

    const now = Date.now();
    const healthStates = getHealthAlertStates();

    for (const veh of vehicles) {
      if (veh.ownerId !== uid) continue;

      const { nextState, events } = evaluateVehicleHealthAlerts(
        veh,
        healthStates[veh.id],
        notificationsRef.current,
        now,
        { ownerOnline: isOnline }
      );
      saveHealthAlertState(veh.id, nextState);

      if (events.length === 0) continue;

      events.forEach((ev) => {
        triggerOwnerAlarm({
          vehicleId: veh.id,
          vehicleName: veh.displayName,
          type: ev.type,
          message: ev.message,
        });

        if (!globalMuted && veh.alertConfig?.pushEnabled !== false) {
          if (isNativeAndroid()) {
            void sendNativeLocalAlert({
              title: `Smart Vehicle Tracker — ${veh.displayName}`,
              body: ev.message,
            });
          } else if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(`NotePad — ${veh.displayName}`, {
              body: ev.message,
              icon: '/pwa-192x192.png',
            });
          }
        }

        if (isOnline) {
          void createNotification({
            ownerId: uid,
            vehicleId: veh.id,
            vehicleName: veh.displayName,
            type: ev.type,
            message: ev.message,
            channel: veh.alertConfig?.smsEnabled ? 'SMS' : 'PUSH',
            deliveryStatus: veh.alertConfig?.smsEnabled ? 'UNKNOWN' : 'LOCAL_DISPLAYED',
          });
        }
        showToast(ev.message);
      });
    }
  }, [
    vehicles,
    notificationsLoaded,
    healthCheckTick,
    globalMonitoringPaused,
    globalMuted,
    uid,
    isOnline,
  ]);

  const activeDestinationsByVehicle = useMemo(() => {
    const map: Record<string, Destination | null> = {};
    for (const v of vehicles) {
      const dests = destinationsByVehicle[v.id] || [];
      map[v.id] = dests.find((d) => d.id === v.activeDestinationId || d.isActive) ?? null;
    }
    return map;
  }, [vehicles, destinationsByVehicle]);

  const activeDestinations = selectedVehicle
    ? destinationsByVehicle[selectedVehicle.id] || []
    : [];
  const activeDestination = selectedVehicle
    ? activeDestinationsByVehicle[selectedVehicle.id] ?? null
    : null;

  const canEditSelected = Boolean(
    selectedVehicle &&
      (selectedVehicle.ownerId === uid ||
        selectedVehicle.authorizedAdminUids.includes(uid))
  );

  // Fleet KPI counts
  const stats = useMemo(() => {
    let live = 0;
    let paused = 0;
    let offlineOrStopped = 0;
    for (const v of vehicles) {
      const st = computeVehicleStatus(v);
      if (st === 'LIVE_TRACKING' || st === 'CONNECTED') live++;
      else if (st === 'TRACKING_PAUSED') paused++;
      else offlineOrStopped++;
    }
    return {
      total: vehicles.length,
      live,
      paused,
      offlineOrStopped,
      unreadAlerts: notifications.filter((n) => !n.read).length,
    };
  }, [vehicles, notifications]);

  const requestBrowserNotifications = async () => {
    if (!('Notification' in window)) {
      showToast('Browser notifications are not supported on this device.');
      return;
    }
    const res = await Notification.requestPermission();
    setNotifPermission(res);
    if (res === 'granted') {
      showToast('Delivery alerts enabled for this device.');
    } else {
      showToast('Notification permission denied.');
    }
  };

  const openConfirm = (cfg: {
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  }) => {
    setConfirmState({ open: true, ...cfg });
  };

  const executeConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } catch (err: unknown) {
      showToast(getFriendlyErrorMessage(err, 'Action could not be completed. Please try again.'));
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleSaveVehicle = async (data: {
    displayName: string;
    plateOrTag: string;
    driverName: string;
    driverPhone: string;
    ownerPhone: string;
    updateIntervalSec: number;
    smsIntervalMin: number;
  }) => {
    if (editingVehicle) {
      await updateVehicleDetails(editingVehicle.id, editingVehicle.ownerId, data);
      showToast(`Updated ${data.displayName} across dashboard, trips, and alerts.`);
    } else {
      const newId = await createVehicle({
        ownerId: uid,
        ...data,
      });
      setSelectedVehicleId(newId);
      showToast(`Added ${data.displayName}. Generate a pairing code to link its driver.`);
    }
  };

  const handleConnectAndTrack = async (v: Vehicle) => {
    if (v.pairingStatus !== 'PAIRED') {
      setPairingVehicle(v);
      return;
    }
    try {
      await requestOneTapConnectAndTrack(v.id);
      setSelectedVehicleId(v.id);
      setActiveTab('map');
      showToast(
        `Connection check sent to ${v.displayName}. Tracking resumes if driver consent and permissions allow.`
      );
    } catch (err: unknown) {
      showToast(getFriendlyErrorMessage(err, 'Could not send connection check. Please try again.'));
    }
  };

  const navItems: Array<{
    id: OwnerTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Fleet', icon: LayoutDashboard },
    { id: 'map', label: 'Live Map', icon: MapIcon },
    { id: 'destinations', label: 'Destinations', icon: MapPin },
    { id: 'health', label: 'Health & Schedule', icon: Activity },
    { id: 'trips', label: 'Trips & Reports', icon: History },
    { id: 'notifications', label: 'Alerts', icon: Bell, badge: stats.unreadAlerts },
    { id: 'users', label: 'Authorized Users', icon: Users },
    { id: 'settings', label: 'Settings & Help', icon: Settings },
  ];

  const statusToneClass = (tone: 'green' | 'amber' | 'red' | 'slate') => {
    switch (tone) {
      case 'green':
        return 'text-emerald-700 dark:text-emerald-400';
      case 'amber':
        return 'text-amber-700 dark:text-amber-400';
      case 'red':
        return 'text-red-600 dark:text-red-400';
      default:
        return 'text-slate-500 dark:text-slate-400';
    }
  };

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar (260px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#0F2557] text-white pt-safe pb-safe no-print">
        <div className="px-6 py-5 border-b border-white/10">
          <div className="text-base font-extrabold tracking-tight whitespace-nowrap">
            NotePad
          </div>
          <div className="mt-0.5 text-xs text-blue-200/80">Owner Command Center</div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[42px] flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#0F2557] font-semibold'
                    : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge != null && item.badge > 0 && (
                  <span
                    className={`font-mono text-xs font-bold tabular-nums ${
                      active ? 'text-red-600' : 'text-amber-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-2.5">
          <button
            type="button"
            onClick={onSwitchToDriverMode}
            className="w-full min-h-[40px] rounded-xl bg-white/10 hover:bg-white/15 px-3 py-2 text-xs font-semibold text-white transition-colors text-left"
          >
            Switch to Driver Mode
          </button>
          <div className="flex items-center justify-between gap-2 pt-1 text-xs text-blue-200/80">
            <span className="truncate">{user.displayName || user.email}</span>
            <button
              type="button"
              onClick={onSignOut}
              title="Sign out"
              className="p-1.5 rounded-lg hover:bg-white/10 text-white"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 pb-[calc(4.75rem+var(--app-safe-bottom))] lg:pb-8">
        {/* Top Bar Contract (Single Row, Clean, Below Android Status Bar) */}
        <header className="sticky top-0 z-30 pt-safe px-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 no-print">
          <div className="h-14 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="lg:hidden text-sm font-extrabold text-[#0F2557] dark:text-white whitespace-nowrap shrink-0">
                NotePad
              </span>
              <span className="hidden lg:inline text-sm font-bold text-slate-900 dark:text-white truncate">
                {navItems.find((n) => n.id === activeTab)?.label}
                {selectedVehicle && ['map', 'destinations', 'health', 'users'].includes(activeTab)
                  ? ` / ${selectedVehicle.displayName}`
                  : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('notifications')}
                aria-label="Open notifications"
                title="Notifications"
                className="relative min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <Bell className="w-4 h-4" />
                {stats.unreadAlerts > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono text-[10px] font-bold flex items-center justify-center leading-none shadow-xs">
                    {stats.unreadAlerts > 9 ? '9+' : stats.unreadAlerts}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setSmsImportOpen(true)}
                aria-label="Import SMS"
                title="Import SMS"
                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Import SMS</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingVehicle(null);
                  setVehicleFormOpen(true);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#0F2557] px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#193a82] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Vehicle</span>
              </button>
            </div>
          </div>
        </header>

        {/* Offline Banner */}
        {!isOnline && (
          <div className="bg-amber-600 text-white px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 no-print">
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            Offline Mode — Viewing cached fleet data. You can still import driver SMS coordinates and run local proximity alerts.
          </div>
        )}

        {/* Toast Feedback */}
        {toast && (
          <div className="fixed bottom-[calc(4.75rem+var(--app-safe-bottom))] lg:bottom-6 right-4 left-4 sm:left-auto z-40 sm:max-w-sm rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-3 text-xs font-semibold shadow-lg no-print">
            {toast}
          </div>
        )}

        <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5 sm:space-y-6">
          {/* Vehicle Selector Strip for Vehicle-Specific Tabs */}
          {vehicles.length > 0 &&
            ['destinations', 'health', 'users'].includes(activeTab) && (
              <div className="flex items-center gap-2 overflow-x-auto scroll-x-touch pb-1 no-print">
                {vehicles.map((v) => {
                  const st = getStatusDisplay(computeVehicleStatus(v));
                  const isSel = v.id === selectedVehicle?.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setSelectedVehicleId(v.id)}
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 ${
                        isSel
                          ? 'bg-[#0F2557] text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{v.displayName}</span>
                      <span
                        className={`text-[11px] font-normal ${
                          isSel ? 'text-blue-200' : statusToneClass(st.tone)
                        }`}
                      >
                        · {st.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

          {/* =============================================================== */}
          {/* TAB 1: FLEET OVERVIEW DASHBOARD                                 */}
          {/* =============================================================== */}
          {activeTab === 'overview' && (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Registered Vehicles
                  </div>
                  <div className="mt-1 font-mono text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {stats.total}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    Live Tracking
                  </div>
                  <div className="mt-1 font-mono text-2xl sm:text-3xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {stats.live}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <div className="text-xs font-medium text-amber-700 dark:text-amber-400">
                    Paused
                  </div>
                  <div className="mt-1 font-mono text-2xl sm:text-3xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                    {stats.paused}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <div className="text-xs font-medium text-red-600 dark:text-red-400">
                    Offline / Stopped
                  </div>
                  <div className="mt-1 font-mono text-2xl sm:text-3xl font-bold text-red-600 dark:text-red-400 tabular-nums">
                    {stats.offlineOrStopped}
                  </div>
                </div>
              </div>

              {/* Master Monitoring & Fleet Controls */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Master Fleet &amp; Monitoring Controls
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Control all owned vehicles at once without deleting pairings or history, or pause only Owner-side alerts independently.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={ownedVehicles.length === 0}
                    onClick={async () => {
                      await applyMasterControlToVehicles(ownedVehicles, 'PAUSE_ALL');
                      showToast('Paused tracking across all active vehicles.');
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause All
                  </button>
                  <button
                    type="button"
                    disabled={ownedVehicles.length === 0}
                    onClick={async () => {
                      await applyMasterControlToVehicles(ownedVehicles, 'RESUME_ALL');
                      showToast('Resume signal sent to all paired vehicles.');
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Resume All
                  </button>
                  <button
                    type="button"
                    disabled={ownedVehicles.length === 0}
                    onClick={() =>
                      openConfirm({
                        title: 'Stop All Vehicle Monitoring?',
                        description:
                          'This ends all active tracking sessions across your owned vehicles. Vehicle pairings, destinations, and trip history are preserved.',
                        confirmLabel: 'Stop All Monitoring',
                        danger: true,
                        onConfirm: async () => {
                          await applyMasterControlToVehicles(ownedVehicles, 'STOP_ALL');
                          showToast('Stopped monitoring across all owned vehicles.');
                        },
                      })
                    }
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Stop All
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = !globalMonitoringPaused;
                      setGlobalMonitoringPaused(next);
                      saveOwnerMonitoringPaused(next);
                      showToast(
                        next
                          ? 'Owner-side monitoring paused (driver GPS unaffected).'
                          : 'Owner-side monitoring resumed.'
                      );
                    }}
                    className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {globalMonitoringPaused ? 'Resume Owner Monitor' : 'Pause Owner Monitor'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = !globalMuted;
                      setGlobalMuted(next);
                      saveOwnerGlobalMute(next);
                      showToast(next ? 'Owner notifications muted.' : 'Owner notifications enabled.');
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {globalMuted ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
                    {globalMuted ? 'Alerts Muted' : 'Alerts Active'}
                  </button>
                </div>
              </div>

              {/* Vehicle Cards Grid */}
              {loadingVehicles ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {[1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-56 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
                    />
                  ))}
                </div>
              ) : vehicles.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-[#0F2557]/10 dark:bg-blue-950 text-[#0F2557] dark:text-blue-400 flex items-center justify-center">
                    <Truck className="w-6 h-6" />
                  </div>
                  <h3 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
                    No vehicles added yet
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                    Add your first vehicle with a custom name (such as College Delivery or Office Van), generate a secure pairing code, and pair the driver&apos;s smartphone.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingVehicle(null);
                      setVehicleFormOpen(true);
                    }}
                    className="mt-5 min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#0F2557] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#193a82]"
                  >
                    <Plus className="w-4 h-4" />
                    Add First Vehicle
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                  {vehicles.map((v) => {
                    const st = computeVehicleStatus(v);
                    const info = getStatusDisplay(st);
                    const isOwner = v.ownerId === uid;
                    const isAdmin = v.authorizedAdminUids.includes(uid);
                    const canControl = isOwner || isAdmin;
                    const vDests = destinationsByVehicle[v.id] || [];
                    const vActiveDest =
                      vDests.find((d) => d.id === v.activeDestinationId || d.isActive) ?? null;
                    const distKm =
                      v.currentLocation && vActiveDest
                        ? haversineDistanceKm(
                            v.currentLocation.lat,
                            v.currentLocation.lng,
                            vActiveDest.lat,
                            vActiveDest.lng
                          )
                        : null;

                    return (
                      <div
                        key={v.id}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                                  {v.displayName}
                                </h3>
                                <span className={`text-xs font-semibold ${statusToneClass(info.tone)}`}>
                                  {info.label}
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                {v.driverName || 'Unassigned driver'}
                                {v.plateOrTag ? ` · ${v.plateOrTag}` : ''} ·{' '}
                                {isOwner ? 'Owner' : isAdmin ? 'Admin' : 'Viewer'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleConnectAndTrack(v)}
                              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#0F2557] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#193a82] whitespace-nowrap shrink-0"
                            >
                              {v.pairingStatus === 'PAIRED' ? (
                                <>
                                  <Radio className="w-3.5 h-3.5" />
                                  Connect &amp; Track
                                </>
                              ) : (
                                <>
                                  <QrCode className="w-3.5 h-3.5" />
                                  Pair Driver
                                </>
                              )}
                            </button>
                          </div>

                          <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                            <div>
                              <div className="text-slate-500 dark:text-slate-400">Last Known</div>
                              <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white tabular-nums truncate">
                                {v.currentLocation
                                  ? `${v.currentLocation.lat.toFixed(4)}, ${v.currentLocation.lng.toFixed(4)}`
                                  : 'No fix'}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500 dark:text-slate-400">Updated</div>
                              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                                {formatRelativeTime(v.currentLocation?.timestamp)}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500 dark:text-slate-400">Battery</div>
                              <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                                {v.health?.batteryLevel != null
                                  ? `${Math.round(v.health.batteryLevel)}%`
                                  : 'Unavailable'}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500 dark:text-slate-400">Source</div>
                              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white truncate">
                                {formatLocationSource(v.currentLocation?.source)}
                              </div>
                            </div>
                          </div>

                          {vActiveDest && (
                            <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-400">
                              Destination: <strong>{vActiveDest.name}</strong> ·{' '}
                              <span className="font-mono tabular-nums">
                                {formatDistance(distKm)}
                              </span>{' '}
                              · Alert radius {vActiveDest.alertRadiusKm} km
                            </p>
                          )}
                        </div>

                        {/* Individual Independent Controls */}
                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedVehicleId(v.id);
                                setActiveTab('map');
                              }}
                              className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              Map
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedVehicleId(v.id);
                                setActiveTab('destinations');
                              }}
                              className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              Destinations
                            </button>

                            {canControl && v.trackingStatus !== 'DISABLED' && (
                              <>
                                {v.trackingStatus === 'PAUSED' || v.trackingStatus === 'STOPPED' ? (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await updateVehicleTrackingState(v.id, 'LIVE');
                                      showToast(`Resumed tracking for ${v.displayName}.`);
                                    }}
                                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-900 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50"
                                  >
                                    <Play className="w-3 h-3" />
                                    Resume
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await updateVehicleTrackingState(v.id, 'PAUSED');
                                      showToast(`Paused ${v.displayName}. Pairing and history preserved.`);
                                    }}
                                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-amber-200 dark:border-amber-900 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/50"
                                  >
                                    <Pause className="w-3 h-3" />
                                    Pause
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    openConfirm({
                                      title: `Stop tracking ${v.displayName}?`,
                                      description:
                                        'Ends the active tracking session without deleting pairing, destinations, or trip history.',
                                      confirmLabel: 'Stop Tracking',
                                      danger: true,
                                      onConfirm: async () => {
                                        await updateVehicleTrackingState(v.id, 'STOPPED');
                                        showToast(`Stopped tracking ${v.displayName}.`);
                                      },
                                    })
                                  }
                                  className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900 px-2.5 py-1 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                                >
                                  <Square className="w-3 h-3" />
                                  Stop
                                </button>
                              </>
                            )}

                            {canControl && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (v.trackingStatus === 'DISABLED') {
                                    void updateVehicleTrackingState(v.id, 'STOPPED').then(() =>
                                      showToast(`Re-enabled ${v.displayName}.`)
                                    );
                                  } else {
                                    openConfirm({
                                      title: `Disable ${v.displayName}?`,
                                      description:
                                        'Tracking will stay disabled until you manually re-enable this vehicle.',
                                      confirmLabel: 'Disable Vehicle',
                                      danger: true,
                                      onConfirm: async () => {
                                        await updateVehicleTrackingState(v.id, 'DISABLED');
                                        showToast(`Disabled ${v.displayName}.`);
                                      },
                                    });
                                  }
                                }}
                                className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                <Power className="w-3 h-3" />
                                {v.trackingStatus === 'DISABLED' ? 'Enable' : 'Disable'}
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            {isOwner && (
                              <button
                                type="button"
                                onClick={() => setPairingVehicle(v)}
                                title="Pairing code / QR"
                                aria-label="Pairing code"
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <QrCode className="w-4 h-4" />
                              </button>
                            )}
                            {canControl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingVehicle(v);
                                  setVehicleFormOpen(true);
                                }}
                                title="Rename / Edit vehicle"
                                aria-label="Edit vehicle"
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                            )}
                            {isOwner && (
                              <button
                                type="button"
                                onClick={() =>
                                  openConfirm({
                                    title: `Delete ${v.displayName}?`,
                                    description:
                                      'Permanently deletes this vehicle record and disconnects any paired driver device.',
                                    confirmLabel: 'Delete Vehicle',
                                    danger: true,
                                    onConfirm: async () => {
                                      await deleteVehicle(v.id);
                                      showToast(`Deleted ${v.displayName}.`);
                                    },
                                  })
                                }
                                title="Delete vehicle"
                                aria-label="Delete vehicle"
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Owner-only local monitoring toggle */}
                        {canControl && (
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                            <span>
                              Owner Alerts: {v.ownerMonitoringPaused ? 'Paused locally' : 'Active'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void updateVehicleOwnerMonitoring(
                                  v.id,
                                  !v.ownerMonitoringPaused
                                ).then(() =>
                                  showToast(
                                    !v.ownerMonitoringPaused
                                      ? `Muted owner monitoring for ${v.displayName} (driver GPS continues).`
                                      : `Resumed owner monitoring for ${v.displayName}.`
                                  )
                                )
                              }
                              className="font-semibold text-[#0F2557] dark:text-blue-400 hover:underline"
                            >
                              {v.ownerMonitoringPaused ? 'Resume Monitoring' : 'Mute This Vehicle'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Quick Live Map Preview below Fleet Cards */}
              {vehicles.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Live Multi-Vehicle Map
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('map')}
                      className="text-xs font-semibold text-[#0F2557] dark:text-blue-400 hover:underline"
                    >
                      Open Full Map View
                    </button>
                  </div>
                  <LiveTrackingMap
                    vehicles={vehicles}
                    selectedVehicleId={selectedVehicle?.id ?? null}
                    onSelectVehicle={(id) => setSelectedVehicleId(id)}
                    activeDestination={activeDestination}
                    activeDestinationsByVehicle={activeDestinationsByVehicle}
                    ownerPosition={ownerPosition}
                    onRelocateOwnerPosition={(coords) => {
                      setOwnerPosition(coords);
                      showToast('Updated your private Owner pin on map (never shared with drivers).');
                    }}
                    isOnline={isOnline}
                    onConnectAndTrack={(v) => void handleConnectAndTrack(v)}
                    onOpenDestinations={() => setActiveTab('destinations')}
                    heightClassName="h-[380px] sm:h-[420px]"
                  />
                </div>
              )}
            </>
          )}

          {/* =============================================================== */}
          {/* TAB 2: RAPIDO-STYLE LIVE TRACKING MAP                           */}
          {/* =============================================================== */}
          {activeTab === 'map' && (
            <LiveTrackingMap
              vehicles={vehicles}
              selectedVehicleId={selectedVehicle?.id ?? null}
              onSelectVehicle={(id) => setSelectedVehicleId(id)}
              activeDestination={activeDestination}
              activeDestinationsByVehicle={activeDestinationsByVehicle}
              ownerPosition={ownerPosition}
              onRelocateOwnerPosition={(coords) => {
                setOwnerPosition(coords);
                showToast('Updated your private Owner pin on map (never shared with drivers).');
              }}
              isOnline={isOnline}
              pickDestinationMode={pickDestinationMode}
              onMapPickCoordinate={(coords) => {
                setPickedCoords(coords);
                setPickDestinationMode(false);
                setActiveTab('destinations');
                showToast('Destination coordinates selected from map.');
              }}
              onConnectAndTrack={(v) => void handleConnectAndTrack(v)}
              onOpenDestinations={() => setActiveTab('destinations')}
              heightClassName="h-[calc(100dvh-250px-var(--app-safe-top)-var(--app-safe-bottom))] min-h-[380px] max-h-[660px] lg:h-[600px] lg:max-h-none"
            />
          )}

          {/* =============================================================== */}
          {/* TAB 3: DYNAMIC DESTINATIONS & ALERT RULES                       */}
          {/* =============================================================== */}
          {activeTab === 'destinations' &&
            (selectedVehicle ? (
              <DestinationsPanel
                vehicle={selectedVehicle}
                destinations={activeDestinations}
                canEdit={canEditSelected}
                isOnline={isOnline}
                pickedCoords={pickedCoords}
                onStartMapPick={() => {
                  setPickDestinationMode(true);
                  setActiveTab('map');
                }}
                onClearPickedCoords={() => setPickedCoords(null)}
                onToast={showToast}
              />
            ) : (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                Add a vehicle first to configure destinations and geofence alerts.
              </div>
            ))}

          {/* =============================================================== */}
          {/* TAB 4: SCHEDULE & VEHICLE HEALTH                                */}
          {/* =============================================================== */}
          {activeTab === 'health' &&
            (selectedVehicle ? (
              <ScheduleAndHealthView
                vehicle={selectedVehicle}
                canEdit={canEditSelected}
                onToast={showToast}
              />
            ) : (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                Add a vehicle first to inspect device health and tracking schedules.
              </div>
            ))}

          {/* =============================================================== */}
          {/* TAB 5: TRIP HISTORY & REPORTS                                   */}
          {/* =============================================================== */}
          {activeTab === 'trips' && (
            <TripReportsView
              vehicles={vehicles}
              selectedVehicleId={selectedVehicle?.id ?? null}
              currentUid={uid}
              onToast={showToast}
            />
          )}

          {/* =============================================================== */}
          {/* TAB 6: NOTIFICATION HISTORY                                     */}
          {/* =============================================================== */}
          {activeTab === 'notifications' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Owner Alert &amp; Notification History
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Delivery proximity, arrival, departure, low battery, connection loss, SOS, and SMS import records. Drivers never have access to this feed.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      unlockAlarmAudio();
                      const sampleVeh = selectedVehicle || vehicles[0];
                      const sampleName = sampleVeh?.displayName || 'Vehicle 1';
                      triggerOwnerAlarm({
                        vehicleId: sampleVeh?.id || '',
                        vehicleName: sampleName,
                        destinationName: activeDestination?.name || 'Active Destination',
                        type: 'PROXIMITY',
                        message: `${sampleName} is near 10 km of ${activeDestination?.name || 'Active Destination'} (Test Alarm).`,
                        distanceKm: 10,
                      });
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 whitespace-nowrap"
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    Test Alarm
                  </button>
                  {notifPermission !== 'granted' && (
                    <button
                      type="button"
                      onClick={() => void requestBrowserNotifications()}
                      className="min-h-[40px] rounded-xl bg-[#0F2557] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#193a82] whitespace-nowrap"
                    >
                      Enable Browser Alerts
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSmsImportOpen(true)}
                    className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                  >
                    Import SMS Alert
                  </button>
                </div>
              </div>

              {notifications.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  No alerts logged yet. Alerts appear here automatically when a vehicle enters a destination radius, arrives, departs, or triggers Emergency SOS.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                        !n.read ? 'bg-blue-50/40 dark:bg-blue-950/20 -mx-3 px-3 rounded-xl' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-xs font-bold ${
                              n.type === 'SOS' || n.type === 'CONNECTION_LOSS'
                                ? 'text-red-600 dark:text-red-400'
                                : n.type === 'LOW_BATTERY'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : n.type === 'ARRIVAL'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-[#0F2557] dark:text-blue-400'
                            }`}
                          >
                            {n.type}
                          </span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-sm font-semibold text-slate-900 dark:text-white">
                            {n.vehicleName}
                          </span>
                          {n.destinationName && (
                            <>
                              <span className="text-xs text-slate-400">·</span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                {n.destinationName}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
                          {n.message}
                        </p>
                        <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Channel: {n.channel} · Status: {n.deliveryStatus}
                          {n.distanceKm != null ? ` · Distance: ${formatDistance(n.distanceKm)}` : ''}
                          {n.createdAt ? ` · ${n.createdAt.toDate().toLocaleString()}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!n.read && (
                          <button
                            type="button"
                            onClick={() => void markNotificationRead(n.id)}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            Mark Read
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteNotification(n.id)}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50"
                          aria-label="Delete notification"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 7: AUTHORIZED USERS (RBAC)                                  */}
          {/* =============================================================== */}
          {activeTab === 'users' &&
            (selectedVehicle ? (
              <AuthorizedUsersView
                vehicle={selectedVehicle}
                currentUid={uid}
                onToast={showToast}
              />
            ) : (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                Add a vehicle first to invite Admins or Viewers.
              </div>
            ))}

          {/* =============================================================== */}
          {/* TAB 8: SETTINGS, PRIVACY & PLATFORM DOCUMENTATION               */}
          {/* =============================================================== */}
          {activeTab === 'settings' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-6">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    App &amp; Device Settings
                  </h3>
                  <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        Interface Theme
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Switch between Light and Dark mode
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onToggleDarkMode}
                      className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                      {darkMode ? 'Light Mode' : 'Dark Mode'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        Operating Mode
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Currently in Owner / Fleet Monitor Mode
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onSwitchToDriverMode}
                      className="min-h-[40px] rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                    >
                      Switch to Driver Mode
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        Proximity Alert Alarm Sound
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Rings and vibrates when any vehicle enters 10 km, 5 km, 2 km, 1 km, or your custom alert radius
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          unlockAlarmAudio();
                          const sampleVeh = selectedVehicle || vehicles[0];
                          const sampleName = sampleVeh?.displayName || 'Vehicle 1';
                          triggerOwnerAlarm({
                            vehicleId: sampleVeh?.id || '',
                            vehicleName: sampleName,
                            destinationName: activeDestination?.name || 'Active Destination',
                            type: 'PROXIMITY',
                            message: `${sampleName} is near 10 km of ${activeDestination?.name || 'Active Destination'} (Test Alarm).`,
                            distanceKm: 10,
                          });
                        }}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#0F2557] px-3 py-2 text-xs font-semibold text-white hover:bg-[#193a82] whitespace-nowrap"
                      >
                        <BellRing className="w-3.5 h-3.5" />
                        Test Alarm
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !globalMuted;
                          setGlobalMuted(next);
                          saveOwnerGlobalMute(next);
                          if (next) stopOwnerAlarm();
                          showToast(next ? 'Alarm sound muted.' : 'Alarm sound enabled.');
                        }}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                      >
                        {globalMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                        {globalMuted ? 'Muted' : 'Sound On'}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        Install Mobile App (PWA)
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Install onto Android or iPhone home screen
                      </div>
                    </div>
                    <PWAInstallButton compact />
                  </div>

                  <div className="pt-2 flex items-center justify-between gap-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Signed in as <strong>{profile?.email || user.email}</strong>
                    </div>
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900 px-3.5 py-2 text-xs font-semibold text-red-600 dark:text-red-400"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 space-y-6">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-[#0F2557] dark:text-blue-400" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Privacy, Security &amp; Platform Transparency
                    </h3>
                  </div>
                  <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <li>
                      <strong>One-Way Location Sharing:</strong> Firestore security rules strictly prevent paired drivers from reading Owner destinations or Owner alert feeds. Owner GPS is never uploaded to the vehicle tracking database.
                    </li>
                    <li>
                      <strong>Consent-First Tracking:</strong> Drivers can pause, stop, or revoke location sharing at any time. One-tap Connect &amp; Track never bypasses device permissions, powered-off phones, or driver revocation.
                    </li>
                    <li>
                      <strong>PWA vs Native Android OS Boundaries:</strong> This application installs onto Android &amp; iOS phones with real GPS, Firestore sync, OpenStreetMap / Leaflet live maps, local offline buffering, and compliant <code className="font-mono">sms:</code> fallback. Unattended locked-screen background GPS services and automatic background SMS inbox reading require a native Android Foreground Service APK and server-side carrier SMS gateway credentials (e.g., Twilio/MSG91), which are never simulated or faked here.
                    </li>
                  </ul>
                  <div className="pt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <HelpCircle className="w-4 h-4 shrink-0" />
                    <span>
                      SMS Fallback Format:{' '}
                      <code className="font-mono">
                        TRACK|VEHICLE_ID|LAT|LNG|ACC|SPEED|ISO_TIME|MSG_ID
                      </code>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Tab Bar (64px interactive area strictly ABOVE Android system nav bar) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe px-safe no-print">
        <div className="grid grid-cols-5 h-16">
          {(
            [
              { id: 'overview', label: 'Fleet', icon: LayoutDashboard },
              { id: 'map', label: 'Map', icon: MapIcon },
              { id: 'destinations', label: 'Stops', icon: MapPin },
              { id: 'notifications', label: 'Alerts', icon: Bell, badge: stats.unreadAlerts },
              { id: 'settings', label: 'More', icon: Settings },
            ] as Array<{
              id: OwnerTab;
              label: string;
              icon: React.ComponentType<{ className?: string }>;
              badge?: number;
            }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex flex-col items-center justify-center min-h-[48px] transition-colors ${
                  active
                    ? 'text-[#0F2557] dark:text-blue-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] mt-1 leading-none">{tab.label}</span>
                {tab.badge != null && tab.badge > 0 && (
                  <span className="absolute top-1.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white font-mono text-[9px] font-bold flex items-center justify-center leading-none">
                    {tab.badge > 9 ? '9+' : tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals */}
      <VehicleFormModal
        open={vehicleFormOpen}
        editingVehicle={editingVehicle}
        defaultOwnerPhone={profile?.phone || ''}
        onClose={() => setVehicleFormOpen(false)}
        onSubmit={handleSaveVehicle}
      />

      <PairingModal
        vehicle={pairingVehicle}
        ownerName={profile?.displayName || user.displayName || 'Fleet Owner'}
        ownerPhone={profile?.phone || ''}
        onClose={() => setPairingVehicle(null)}
        onRevoke={(v) => {
          setPairingVehicle(null);
          openConfirm({
            title: `Revoke driver pairing for ${v.displayName}?`,
            description:
              'The currently paired driver smartphone will immediately lose permission to upload coordinates for this vehicle.',
            confirmLabel: 'Revoke Pairing',
            danger: true,
            onConfirm: async () => {
              await revokeVehiclePairing(v.id);
              showToast(`Driver pairing revoked for ${v.displayName}.`);
            },
          });
        }}
      />

      <SmsImportModal
        open={smsImportOpen}
        vehicles={vehicles}
        destinationsByVehicle={destinationsByVehicle}
        isOnline={isOnline}
        onLocalVehicleLocationUpdate={(vehId, loc) => {
          setLocalVehicleOverrides((prev) => ({ ...prev, [vehId]: loc }));
        }}
        onTriggerAlarm={(alarm) => triggerOwnerAlarm(alarm)}
        onClose={() => setSmsImportOpen(false)}
        onToast={showToast}
      />

      {/* Active Proximity / Arrival / SOS Owner Alert Alarm Modal */}
      {activeAlarm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-safe overflow-y-auto modal-scroll no-print"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="owner-alarm-title"
        >
          <div className="w-full max-w-md max-h-[calc(100dvh-2rem-var(--app-safe-top)-var(--app-safe-bottom))] overflow-y-auto modal-scroll rounded-2xl border-2 border-amber-400 dark:border-amber-500 bg-white dark:bg-slate-900 p-6 shadow-2xl my-auto">
            <div className="flex items-start gap-4">
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 animate-pulse ${
                  activeAlarm.type === 'SOS' || activeAlarm.type === 'CONNECTION_LOSS'
                    ? 'bg-red-600 text-white'
                    : activeAlarm.type === 'ARRIVAL'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-amber-500 text-white'
                }`}
              >
                <BellRing className="w-6 h-6" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                  {activeAlarm.type === 'SOS'
                    ? 'Emergency SOS Alarm'
                    : activeAlarm.type === 'ARRIVAL'
                      ? 'Vehicle Arrival Alarm'
                      : activeAlarm.type === 'DEPARTURE'
                        ? 'Vehicle Departure Alert'
                        : activeAlarm.type === 'LOW_BATTERY'
                          ? 'Low Battery Warning'
                          : activeAlarm.type === 'CONNECTION_LOSS'
                            ? 'Connection Loss Alert'
                            : 'Proximity Range Alarm'}
                </div>
                <h3
                  id="owner-alarm-title"
                  className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white"
                >
                  {activeAlarm.vehicleName}
                </h3>
                <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-200 leading-relaxed">
                  {activeAlarm.message}
                </p>
                {activeAlarm.destinationName && (
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    Destination: <strong>{activeAlarm.destinationName}</strong>
                  </p>
                )}
              </div>
            </div>

            <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
              {activeAlarm.vehicleId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedVehicleId(activeAlarm.vehicleId);
                    setActiveTab('map');
                    dismissOwnerAlarm();
                  }}
                  className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  View on Live Map
                </button>
              )}
              <button
                type="button"
                onClick={dismissOwnerAlarm}
                className="min-h-[44px] rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-700 whitespace-nowrap"
              >
                Stop Alarm &amp; Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmState && (
        <ConfirmDialog
          open={confirmState.open}
          title={confirmState.title}
          description={confirmState.description}
          confirmLabel={confirmState.confirmLabel}
          danger={confirmState.danger}
          busy={confirmBusy}
          onConfirm={() => void executeConfirm()}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </div>
  );
};
