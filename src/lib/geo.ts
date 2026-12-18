import type {
  ComputedConnectionStatus,
  Destination,
  NotificationRecord,
  Vehicle,
  VehicleLocation,
  VehicleSchedule,
} from '../types/tracker';

const EARTH_RADIUS_KM = 6371.0088;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Haversine great-circle distance in kilometers between two WGS84 coordinates.
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function formatDistance(km: number | null | undefined): string {
  if (km == null || Number.isNaN(km)) return 'Distance unavailable';
  if (km < 1) {
    return `${Math.round(km * 1000)} m`;
  }
  return `${km.toFixed(2)} km`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds) || seconds < 0) return 'Unavailable';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export function formatRelativeTime(
  epochMs: number | null | undefined,
  now: number = Date.now()
): string {
  if (!epochMs) return 'No updates yet';
  const diffSec = Math.max(0, Math.floor((now - epochMs) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/**
 * Location freshness threshold: > 3 minutes without update is considered STALE.
 */
export const STALE_LOCATION_MS = 3 * 60 * 1000;
export const MAX_ACCEPTABLE_GPS_ACCURACY_M = 250;

export function isLocationStale(
  loc: VehicleLocation | null | undefined,
  now: number = Date.now()
): boolean {
  if (!loc || !loc.timestamp) return true;
  return now - loc.timestamp > STALE_LOCATION_MS;
}

/**
 * Reject impossible GPS jumps (> 240 km/h implied speed over a short window).
 */
export function isImplausibleGpsJump(
  prev: VehicleLocation | null | undefined,
  next: VehicleLocation
): boolean {
  if (!prev) return false;
  const dtHours = (next.timestamp - prev.timestamp) / 3_600_000;
  if (dtHours <= 0) return true;
  const distKm = haversineDistanceKm(prev.lat, prev.lng, next.lat, next.lng);
  if (distKm < 0.15) return false;
  const impliedKmh = distKm / dtHours;
  return impliedKmh > 240;
}

/**
 * Determine accurate, transparent connection status for a vehicle.
 * Never reports a stale or unavailable location as LIVE_TRACKING.
 */
export function computeVehicleStatus(
  vehicle: Vehicle,
  now: number = Date.now()
): ComputedConnectionStatus {
  if (vehicle.trackingStatus === 'DISABLED') return 'DISABLED';
  if (vehicle.pairingStatus !== 'PAIRED' || !vehicle.driverId) return 'DISCONNECTED';
  if (vehicle.driverControlState === 'REVOKED') return 'DISCONNECTED';
  if (vehicle.trackingStatus === 'PAUSED' || vehicle.driverControlState === 'PAUSED') {
    return 'TRACKING_PAUSED';
  }
  if (vehicle.trackingStatus === 'STOPPED' || vehicle.driverControlState === 'STOPPED') {
    return 'TRACKING_STOPPED';
  }

  const loc = vehicle.currentLocation;
  const heartbeat = vehicle.health?.lastHeartbeatAt ?? loc?.timestamp ?? null;
  const recentReconnect =
    vehicle.reconnectRequestedAt &&
    now - vehicle.reconnectRequestedAt < 30_000 &&
    (!heartbeat || heartbeat < vehicle.reconnectRequestedAt);

  if (recentReconnect) return 'CONNECTING';

  if (vehicle.health?.gpsStatus === 'DENIED' || vehicle.health?.gpsStatus === 'UNAVAILABLE') {
    return 'GPS_UNAVAILABLE';
  }

  if (vehicle.health?.internetStatus === 'OFFLINE' && (!loc || isLocationStale(loc, now))) {
    return 'DRIVER_OFFLINE';
  }

  if (!loc) return 'PAIRED';

  if (isLocationStale(loc, now)) {
    return 'STALE_LOCATION';
  }

  if (vehicle.trackingStatus === 'LIVE' && vehicle.driverControlState === 'ACTIVE') {
    return 'LIVE_TRACKING';
  }

  return 'CONNECTED';
}

export function getStatusDisplay(status: ComputedConnectionStatus): {
  label: string;
  tone: 'green' | 'amber' | 'red' | 'slate';
  description: string;
} {
  switch (status) {
    case 'LIVE_TRACKING':
      return {
        label: 'Live Tracking',
        tone: 'green',
        description: 'Fresh coordinates received from driver device',
      };
    case 'CONNECTED':
      return {
        label: 'Connected',
        tone: 'green',
        description: 'Communication established with driver device',
      };
    case 'PAIRED':
      return {
        label: 'Paired',
        tone: 'slate',
        description: 'Driver device registered, awaiting first location fix',
      };
    case 'CONNECTING':
      return {
        label: 'Connecting',
        tone: 'amber',
        description: 'Checking driver device availability and consent',
      };
    case 'TRACKING_PAUSED':
      return {
        label: 'Paused',
        tone: 'amber',
        description: 'Tracking paused; pairing and history preserved',
      };
    case 'TRACKING_STOPPED':
      return {
        label: 'Stopped',
        tone: 'red',
        description: 'Active tracking session has ended',
      };
    case 'DRIVER_OFFLINE':
      return {
        label: 'Driver Offline',
        tone: 'red',
        description: 'Driver device is currently unreachable over internet',
      };
    case 'STALE_LOCATION':
      return {
        label: 'Stale Location',
        tone: 'amber',
        description: 'Last received coordinates are older than 3 minutes',
      };
    case 'GPS_UNAVAILABLE':
      return {
        label: 'GPS Unavailable',
        tone: 'red',
        description: 'Location provider unavailable or permission denied',
      };
    case 'DISABLED':
      return {
        label: 'Disabled',
        tone: 'slate',
        description: 'Vehicle tracking disabled until re-enabled',
      };
    case 'DISCONNECTED':
    default:
      return {
        label: 'Disconnected',
        tone: 'red',
        description: 'No paired driver device linked',
      };
  }
}

export function formatLocationSource(source: VehicleLocation['source'] | undefined): string {
  switch (source) {
    case 'GPS_LIVE':
      return 'GPS Live';
    case 'SMS_RECEIVED':
      return 'SMS Received';
    case 'NETWORK_APPROX':
      return 'Network Approximate';
    case 'STORED_OFFLINE':
      return 'Stored Offline';
    case 'UNAVAILABLE':
    default:
      return 'Unavailable';
  }
}

/**
 * Evaluate whether current time falls inside the vehicle's configured schedule.
 */
export function isWithinSchedule(schedule: VehicleSchedule | undefined): {
  activeNow: boolean;
  summary: string;
} {
  if (!schedule || !schedule.enabled) {
    return { activeNow: true, summary: 'Manual (Schedule disabled)' };
  }
  try {
    const now = new Date();
    const tz = schedule.timezone || 'Asia/Kolkata';
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const weekday = (parts.find((p) => p.type === 'weekday')?.value ?? 'MON')
      .slice(0, 3)
      .toUpperCase();
    const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
    const currentHm = `${hour}:${minute}`;
    const dayMatches = schedule.days.includes(weekday);
    const inRange = currentHm >= schedule.startTime && currentHm <= schedule.endTime;
    return {
      activeNow: dayMatches && inRange,
      summary: `${schedule.startTime} – ${schedule.endTime} (${tz})`,
    };
  } catch {
    return {
      activeNow: true,
      summary: `${schedule.startTime} – ${schedule.endTime}`,
    };
  }
}

/**
 * SMS Offline Location Protocol:
 * TRACK|VEHICLE_ID|LATITUDE|LONGITUDE|ACCURACY|SPEED|TIMESTAMP|MESSAGE_ID
 */
export function buildSmsLocationPayload(
  vehicleId: string,
  loc: VehicleLocation,
  messageId?: string
): string {
  const msgId = messageId || `MSG${Date.now().toString(36).toUpperCase()}`;
  const iso = new Date(loc.timestamp).toISOString();
  const speed = loc.speed != null ? Math.round(loc.speed) : 0;
  const acc = Math.round(loc.accuracy);
  return `TRACK|${vehicleId}|${loc.lat.toFixed(6)}|${loc.lng.toFixed(6)}|${acc}|${speed}|${iso}|${msgId}`;
}

export function buildSmsComposeUri(phone: string, body: string): string {
  const cleanPhone = phone.replace(/[^\d+]/g, '');
  const encodedBody = encodeURIComponent(body);
  return `sms:${cleanPhone}?body=${encodedBody}`;
}

export interface ParsedSmsResult {
  valid: boolean;
  error?: string;
  vehicleId?: string;
  messageId?: string;
  location?: VehicleLocation;
}

export function parseAndValidateSmsPayload(
  rawText: string,
  expectedVehicleIds: string[],
  seenMessageIds: Set<string>
): ParsedSmsResult {
  const trimmed = rawText.trim();
  const parts = trimmed.split('|');
  if (parts.length !== 8 || parts[0] !== 'TRACK') {
    return {
      valid: false,
      error:
        'Invalid format. Expected: TRACK|VEHICLE_ID|LAT|LNG|ACCURACY|SPEED|TIMESTAMP|MESSAGE_ID',
    };
  }

  const [, vehicleId, latStr, lngStr, accStr, speedStr, tsStr, messageId] = parts;

  if (!vehicleId || !expectedVehicleIds.includes(vehicleId)) {
    return {
      valid: false,
      error: `Vehicle ID "${vehicleId}" is not registered under your authorized fleet.`,
    };
  }

  if (!messageId || messageId.length < 3 || messageId.length > 64) {
    return { valid: false, error: 'Missing or invalid Message ID.' };
  }

  if (seenMessageIds.has(messageId)) {
    return {
      valid: false,
      error: `Duplicate SMS rejected (Message ID ${messageId} was already processed).`,
    };
  }

  const lat = Number(latStr);
  const lng = Number(lngStr);
  const accuracy = Number(accStr);
  const speed = Number(speedStr);
  const timestamp = Date.parse(tsStr);

  if (Number.isNaN(lat) || lat < -90 || lat > 90 || Number.isNaN(lng) || lng < -180 || lng > 180) {
    return { valid: false, error: 'Coordinates out of valid WGS84 latitude/longitude bounds.' };
  }

  if (Number.isNaN(accuracy) || accuracy < 0 || accuracy > 50000) {
    return { valid: false, error: 'Invalid GPS accuracy value.' };
  }

  if (Number.isNaN(timestamp)) {
    return { valid: false, error: 'Invalid ISO timestamp in SMS message.' };
  }

  // Reject timestamps more than 5 minutes in the future or older than 7 days
  const now = Date.now();
  if (timestamp > now + 5 * 60 * 1000) {
    return { valid: false, error: 'SMS timestamp is in the future and failed validation.' };
  }
  if (now - timestamp > 7 * 24 * 60 * 60 * 1000) {
    return { valid: false, error: 'SMS timestamp is older than 7 days.' };
  }

  return {
    valid: true,
    vehicleId,
    messageId,
    location: {
      lat,
      lng,
      accuracy,
      speed: Number.isNaN(speed) ? null : speed,
      bearing: null,
      timestamp,
      source: 'SMS_RECEIVED',
    },
  };
}

/**
 * Owner-only Geofence Evaluation with Hysteresis & Cooldown
 */
export interface GeofenceState {
  destinationId: string;
  insideArrival: boolean;
  triggeredThresholdsKm: number[];
  lastAlertAt: number;
}

export interface GeofenceAlertEvent {
  type: 'PROXIMITY' | 'ARRIVAL' | 'DEPARTURE';
  message: string;
  distanceKm: number;
}

export function evaluateGeofence(
  vehicle: Vehicle,
  destination: Destination,
  loc: VehicleLocation,
  prevState: GeofenceState | undefined
): { nextState: GeofenceState; events: GeofenceAlertEvent[] } {
  const state: GeofenceState =
    prevState && prevState.destinationId === destination.id
      ? {
          ...prevState,
          triggeredThresholdsKm: [...prevState.triggeredThresholdsKm],
        }
      : {
          destinationId: destination.id,
          insideArrival: false,
          triggeredThresholdsKm: [],
          lastAlertAt: 0,
        };

  const events: GeofenceAlertEvent[] = [];

  // Accuracy check: skip noisy fixes (> 250m) to avoid false geofence triggers
  if (loc.accuracy > MAX_ACCEPTABLE_GPS_ACCURACY_M) {
    return { nextState: state, events };
  }

  const distKm = haversineDistanceKm(loc.lat, loc.lng, destination.lat, destination.lng);
  const cfg = vehicle.alertConfig;
  const arrivalKm = Math.max(0.15, (cfg?.arrivalRadiusMeters ?? 250) / 1000);
  // Hysteresis exit margin: +120m beyond arrival radius prevents GPS boundary chatter
  const departureKm = arrivalKm + 0.12;
  const cooldownMs = 60_000;
  const now = Date.now();

  // Arrival detection
  if (!state.insideArrival && distKm <= arrivalKm) {
    state.insideArrival = true;
    if (cfg?.arrivalAlerts !== false) {
      events.push({
        type: 'ARRIVAL',
        distanceKm: Number(distKm.toFixed(3)),
        message: `${vehicle.displayName} has arrived at ${destination.name}.`,
      });
      state.lastAlertAt = now;
    }
  } else if (state.insideArrival && distKm >= departureKm) {
    // Departure detection with hysteresis
    state.insideArrival = false;
    state.triggeredThresholdsKm = [];
    if (cfg?.departureAlerts !== false) {
      events.push({
        type: 'DEPARTURE',
        distanceKm: Number(distKm.toFixed(2)),
        message: `${vehicle.displayName} has departed from ${destination.name}.`,
      });
      state.lastAlertAt = now;
    }
  }

  // Proximity thresholds (sorted ascending so closest crossed threshold fires cleanly)
  if (!state.insideArrival && cfg?.proximityAlerts !== false) {
    const configuredRadius = destination.alertRadiusKm || cfg?.radiusKm || 5;
    const rawThresholds = Array.from(
      new Set([configuredRadius, ...(cfg?.thresholdsKm ?? [10, 5, 2, 1])])
    ).sort((a, b) => a - b);

    for (const threshold of rawThresholds) {
      if (distKm <= threshold && !state.triggeredThresholdsKm.includes(threshold)) {
        state.triggeredThresholdsKm.push(threshold);
        if (now - state.lastAlertAt >= cooldownMs || events.length === 0) {
          const rangeLabel =
            threshold < 1 ? `${Math.round(threshold * 1000)} m` : `${threshold} km`;
          events.push({
            type: 'PROXIMITY',
            distanceKm: Number(distKm.toFixed(2)),
            message: `${vehicle.displayName} is near ${rangeLabel} of ${destination.name} (${formatDistance(distKm)} away).`,
          });
          state.lastAlertAt = now;
          break; // Avoid firing multiple nested thresholds on a single location jump
        }
      }
    }
  }

  return { nextState: state, events };
}

/**
 * Owner-only Health & Connection Alert Evaluation with Hysteresis, Cooldown,
 * and Refresh/Reconnection Deduplication.
 */
export const LOW_BATTERY_THRESHOLD_PERCENT = 15;
export const LOW_BATTERY_RECOVERY_PERCENT = 20;
export const LOW_BATTERY_COOLDOWN_MS = 30 * 60 * 1000;
export const CONNECTION_LOSS_COOLDOWN_MS = 15 * 60 * 1000;

export interface HealthAlertState {
  lowBatteryActive: boolean;
  lastLowBatteryAlertAt: number;
  connectionLossActive: boolean;
  lastConnectionLossAlertAt: number;
}

export interface HealthAlertEvent {
  type: 'LOW_BATTERY' | 'CONNECTION_LOSS';
  message: string;
}

export type RecentNotificationRef = Pick<
  NotificationRecord,
  'vehicleId' | 'type' | 'createdAt'
> & {
  createdAtMs?: number;
};

function getNotificationTimeMs(n: RecentNotificationRef): number {
  if (typeof n.createdAtMs === 'number' && Number.isFinite(n.createdAtMs)) {
    return n.createdAtMs;
  }
  const ts = n.createdAt as unknown;
  if (ts && typeof ts === 'object') {
    const maybe = ts as { toMillis?: () => number; seconds?: number };
    if (typeof maybe.toMillis === 'function') {
      return maybe.toMillis();
    }
    if (typeof maybe.seconds === 'number') {
      return maybe.seconds * 1000;
    }
  }
  return 0;
}

function getLatestNotificationMs(
  notifications: RecentNotificationRef[],
  vehicleId: string,
  type: 'LOW_BATTERY' | 'CONNECTION_LOSS'
): number {
  let latest = 0;
  for (const n of notifications) {
    if (n.vehicleId === vehicleId && n.type === type) {
      const ms = getNotificationTimeMs(n);
      if (ms > latest) latest = ms;
    }
  }
  return latest;
}

export function evaluateVehicleHealthAlerts(
  vehicle: Vehicle,
  prevState: HealthAlertState | undefined,
  recentNotifications: RecentNotificationRef[] = [],
  now: number = Date.now(),
  options: { ownerOnline?: boolean } = { ownerOnline: true }
): { nextState: HealthAlertState; events: HealthAlertEvent[] } {
  const state: HealthAlertState = prevState
    ? { ...prevState }
    : {
        lowBatteryActive: false,
        lastLowBatteryAlertAt: 0,
        connectionLossActive: false,
        lastConnectionLossAlertAt: 0,
      };

  const events: HealthAlertEvent[] = [];

  if (
    vehicle.pairingStatus !== 'PAIRED' ||
    !vehicle.driverId ||
    vehicle.driverControlState === 'REVOKED' ||
    vehicle.trackingStatus === 'DISABLED' ||
    vehicle.ownerMonitoringPaused
  ) {
    return { nextState: state, events };
  }

  const cfg = vehicle.alertConfig;

  // 1) Low Battery Warning (<= 15%, recovers above 20% hysteresis)
  if (vehicle.trackingStatus !== 'STOPPED' && cfg?.lowBatteryAlerts !== false) {
    const battery = vehicle.health?.batteryLevel;
    if (battery != null && Number.isFinite(battery)) {
      if (battery <= LOW_BATTERY_THRESHOLD_PERCENT) {
        if (!state.lowBatteryActive) {
          const latestNotifMs = getLatestNotificationMs(
            recentNotifications,
            vehicle.id,
            'LOW_BATTERY'
          );
          const lastTelemetryMs = Math.max(
            vehicle.health?.lastHeartbeatAt ?? 0,
            vehicle.currentLocation?.timestamp ?? 0
          );
          const suppressedByRecentNotif =
            latestNotifMs > 0 &&
            (now - latestNotifMs < LOW_BATTERY_COOLDOWN_MS ||
              (lastTelemetryMs > 0 && latestNotifMs >= lastTelemetryMs));

          if (suppressedByRecentNotif) {
            state.lowBatteryActive = true;
            state.lastLowBatteryAlertAt = Math.max(
              state.lastLowBatteryAlertAt,
              latestNotifMs
            );
          } else if (now - state.lastLowBatteryAlertAt >= LOW_BATTERY_COOLDOWN_MS) {
            const pct = Math.max(0, Math.round(battery));
            const chargingNote = vehicle.health?.isCharging ? ' (charging)' : '';
            events.push({
              type: 'LOW_BATTERY',
              message: `${vehicle.displayName} driver phone battery is low (${pct}%${chargingNote}).`,
            });
            state.lowBatteryActive = true;
            state.lastLowBatteryAlertAt = now;
          }
        }
      } else if (battery > LOW_BATTERY_RECOVERY_PERCENT) {
        state.lowBatteryActive = false;
      }
    }
  }

  // 2) Connection Loss Alert (stale > 3 min or driver offline while tracking is LIVE)
  if (
    options.ownerOnline !== false &&
    vehicle.trackingStatus === 'LIVE' &&
    vehicle.driverControlState === 'ACTIVE' &&
    cfg?.connectionLossAlerts !== false
  ) {
    const status = computeVehicleStatus(vehicle, now);
    if (status !== 'CONNECTING') {
      const loc = vehicle.currentLocation;
      const heartbeat = vehicle.health?.lastHeartbeatAt ?? null;
      const isOffline =
        status === 'DRIVER_OFFLINE' || vehicle.health?.internetStatus === 'OFFLINE';
      const isStale =
        status === 'STALE_LOCATION' ||
        (Boolean(loc) && isLocationStale(loc, now)) ||
        (!loc && Boolean(heartbeat) && now - (heartbeat ?? 0) > STALE_LOCATION_MS);

      if (isOffline || isStale) {
        if (!state.connectionLossActive) {
          const latestNotifMs = getLatestNotificationMs(
            recentNotifications,
            vehicle.id,
            'CONNECTION_LOSS'
          );
          const staleAnchorMs = loc?.timestamp
            ? loc.timestamp + STALE_LOCATION_MS
            : heartbeat
              ? heartbeat + STALE_LOCATION_MS
              : 0;
          const offlineAnchorMs = Math.max(loc?.timestamp ?? 0, heartbeat ?? 0);
          const outageAnchorMs =
            isOffline && !isStale
              ? offlineAnchorMs
              : Math.max(staleAnchorMs, offlineAnchorMs);

          const suppressedByRecentNotif =
            latestNotifMs > 0 &&
            (now - latestNotifMs < CONNECTION_LOSS_COOLDOWN_MS ||
              (outageAnchorMs > 0 && latestNotifMs >= outageAnchorMs));

          if (suppressedByRecentNotif) {
            state.connectionLossActive = true;
            state.lastConnectionLossAlertAt = Math.max(
              state.lastConnectionLossAlertAt,
              latestNotifMs
            );
          } else if (now - state.lastConnectionLossAlertAt >= CONNECTION_LOSS_COOLDOWN_MS) {
            const lastSeenMs = loc?.timestamp ?? heartbeat;
            const rel = lastSeenMs ? formatRelativeTime(lastSeenMs, now) : 'no recent update';
            const message =
              isOffline && !isStale
                ? `${vehicle.displayName} driver device went offline.`
                : isOffline
                  ? `${vehicle.displayName} driver device is offline (last update ${rel}).`
                  : `${vehicle.displayName} connection lost or GPS stale (${rel}, > 3 min).`;
            events.push({
              type: 'CONNECTION_LOSS',
              message,
            });
            state.connectionLossActive = true;
            state.lastConnectionLossAlertAt = now;
          }
        }
      } else if (
        vehicle.health?.internetStatus !== 'OFFLINE' &&
        Boolean(loc) &&
        !isLocationStale(loc, now)
      ) {
        state.connectionLossActive = false;
      }
    }
  }

  return { nextState: state, events };
}

