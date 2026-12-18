import {
  DEFAULT_DRIVER_APPEARANCE,
  type Destination,
  type DriverAppearancePrefs,
  type OfflineQueuedLocation,
  type Vehicle,
} from '../types/tracker';
import type { GeofenceState, HealthAlertState } from './geo';

const KEYS = {
  OFFLINE_QUEUE: 'svt_offline_location_queue_v1',
  SEEN_SMS_IDS: 'svt_seen_sms_message_ids_v1',
  GEOFENCE_STATES: 'svt_geofence_states_v1',
  HEALTH_ALERT_STATES: 'svt_health_alert_states_v1',
  DRIVER_APPEARANCE: 'svt_driver_appearance_v1',
  CACHED_VEHICLES: 'svt_cached_owner_vehicles_v1',
  CACHED_DESTINATIONS: 'svt_cached_owner_destinations_v1',
  OWNER_THEME_DARK: 'svt_owner_dark_mode_v1',
  OWNER_GLOBAL_MUTE: 'svt_owner_notifications_muted_v1',
  OWNER_MONITORING_PAUSED: 'svt_owner_monitoring_paused_v1',
  PAIRED_VEHICLE_HINT: 'svt_driver_paired_vehicle_id_v1',
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('Local offline storage write failed:', err);
  }
}

export function getOfflineLocationQueue(): OfflineQueuedLocation[] {
  return safeRead<OfflineQueuedLocation[]>(KEYS.OFFLINE_QUEUE, []);
}

export function enqueueOfflineLocation(item: OfflineQueuedLocation): OfflineQueuedLocation[] {
  const queue = getOfflineLocationQueue();
  // Deduplicate by timestamp + vehicleId
  if (
    queue.some(
      (q) => q.vehicleId === item.vehicleId && q.location.timestamp === item.location.timestamp
    )
  ) {
    return queue;
  }
  const updated = [...queue, item].slice(-250);
  safeWrite(KEYS.OFFLINE_QUEUE, updated);
  return updated;
}

export function removeOfflineLocationsByIds(ids: string[]): OfflineQueuedLocation[] {
  const idSet = new Set(ids);
  const updated = getOfflineLocationQueue().filter((q) => !idSet.has(q.id));
  safeWrite(KEYS.OFFLINE_QUEUE, updated);
  return updated;
}

export function clearOfflineQueue(): void {
  safeWrite(KEYS.OFFLINE_QUEUE, []);
}

export function getSeenSmsIds(): Set<string> {
  return new Set(safeRead<string[]>(KEYS.SEEN_SMS_IDS, []));
}

export function markSmsIdSeen(messageId: string): void {
  const list = safeRead<string[]>(KEYS.SEEN_SMS_IDS, []);
  if (!list.includes(messageId)) {
    safeWrite(KEYS.SEEN_SMS_IDS, [...list, messageId].slice(-500));
  }
}

export function getGeofenceStates(): Record<string, GeofenceState> {
  return safeRead<Record<string, GeofenceState>>(KEYS.GEOFENCE_STATES, {});
}

export function saveGeofenceState(vehicleId: string, state: GeofenceState): void {
  const all = getGeofenceStates();
  all[vehicleId] = state;
  safeWrite(KEYS.GEOFENCE_STATES, all);
}

export function resetGeofenceState(vehicleId: string): void {
  const all = getGeofenceStates();
  delete all[vehicleId];
  safeWrite(KEYS.GEOFENCE_STATES, all);
}

export function getHealthAlertStates(): Record<string, HealthAlertState> {
  return safeRead<Record<string, HealthAlertState>>(KEYS.HEALTH_ALERT_STATES, {});
}

export function saveHealthAlertState(vehicleId: string, state: HealthAlertState): void {
  const all = getHealthAlertStates();
  all[vehicleId] = state;
  safeWrite(KEYS.HEALTH_ALERT_STATES, all);
}

export function resetHealthAlertState(vehicleId: string): void {
  const all = getHealthAlertStates();
  delete all[vehicleId];
  safeWrite(KEYS.HEALTH_ALERT_STATES, all);
}

export function getDriverAppearance(): DriverAppearancePrefs {
  return {
    ...DEFAULT_DRIVER_APPEARANCE,
    ...safeRead<Partial<DriverAppearancePrefs>>(KEYS.DRIVER_APPEARANCE, {}),
  };
}

export function saveDriverAppearance(prefs: DriverAppearancePrefs): void {
  safeWrite(KEYS.DRIVER_APPEARANCE, prefs);
}

export function cacheOwnerVehicles(vehicles: Vehicle[]): void {
  safeWrite(KEYS.CACHED_VEHICLES, vehicles);
}

export function getCachedOwnerVehicles(): Vehicle[] {
  return safeRead<Vehicle[]>(KEYS.CACHED_VEHICLES, []);
}

export function cacheVehicleDestinations(vehicleId: string, destinations: Destination[]): void {
  const all = safeRead<Record<string, Destination[]>>(KEYS.CACHED_DESTINATIONS, {});
  all[vehicleId] = destinations;
  safeWrite(KEYS.CACHED_DESTINATIONS, all);
}

export function getCachedVehicleDestinations(vehicleId: string): Destination[] {
  const all = safeRead<Record<string, Destination[]>>(KEYS.CACHED_DESTINATIONS, {});
  return all[vehicleId] ?? [];
}

export function getOwnerDarkMode(): boolean {
  return safeRead<boolean>(KEYS.OWNER_THEME_DARK, false);
}

export function saveOwnerDarkMode(dark: boolean): void {
  safeWrite(KEYS.OWNER_THEME_DARK, dark);
}

export function getOwnerGlobalMute(): boolean {
  return safeRead<boolean>(KEYS.OWNER_GLOBAL_MUTE, false);
}

export function saveOwnerGlobalMute(muted: boolean): void {
  safeWrite(KEYS.OWNER_GLOBAL_MUTE, muted);
}

export function getOwnerMonitoringPaused(): boolean {
  return safeRead<boolean>(KEYS.OWNER_MONITORING_PAUSED, false);
}

export function saveOwnerMonitoringPaused(paused: boolean): void {
  safeWrite(KEYS.OWNER_MONITORING_PAUSED, paused);
}

export function getPairedVehicleHint(): string | null {
  return safeRead<string | null>(KEYS.PAIRED_VEHICLE_HINT, null);
}

export function savePairedVehicleHint(vehicleId: string | null): void {
  safeWrite(KEYS.PAIRED_VEHICLE_HINT, vehicleId);
}
