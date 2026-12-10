import type { Timestamp } from 'firebase/firestore';

export type OperatingMode = 'OWNER' | 'DRIVER';

export type PairingStatus = 'UNPAIRED' | 'PAIRED' | 'REVOKED';
export type TrackingStatus = 'LIVE' | 'PAUSED' | 'STOPPED' | 'DISABLED';
export type DriverControlState = 'ACTIVE' | 'PAUSED' | 'STOPPED' | 'REVOKED';
export type LocationSource =
  | 'GPS_LIVE'
  | 'SMS_RECEIVED'
  | 'NETWORK_APPROX'
  | 'STORED_OFFLINE'
  | 'UNAVAILABLE';

export type ComputedConnectionStatus =
  | 'LIVE_TRACKING'
  | 'CONNECTED'
  | 'PAIRED'
  | 'CONNECTING'
  | 'TRACKING_PAUSED'
  | 'TRACKING_STOPPED'
  | 'DRIVER_OFFLINE'
  | 'STALE_LOCATION'
  | 'GPS_UNAVAILABLE'
  | 'DISABLED'
  | 'DISCONNECTED';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  preferredMode: OperatingMode;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface VehicleLocation {
  lat: number;
  lng: number;
  accuracy: number;
  speed?: number | null; // km/h
  bearing?: number | null; // degrees 0-360
  timestamp: number; // epoch ms
  source: LocationSource;
}

export interface VehicleHealth {
  batteryLevel?: number | null; // 0-100
  isCharging?: boolean | null;
  gpsStatus?: string; // 'ACTIVE' | 'WEAK' | 'DENIED' | 'UNAVAILABLE'
  internetStatus?: string; // 'ONLINE' | 'OFFLINE'
  smsAvailable?: boolean | null;
  lastHeartbeatAt?: number | null;
}

export interface VehicleAlertConfig {
  radiusKm: number;
  thresholdsKm: number[];
  arrivalRadiusMeters: number;
  pushEnabled: boolean;
  smsEnabled: boolean;
  arrivalAlerts: boolean;
  departureAlerts: boolean;
  proximityAlerts: boolean;
  sosAlerts: boolean;
  lowBatteryAlerts: boolean;
  connectionLossAlerts: boolean;
}

export interface VehicleSchedule {
  enabled: boolean;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  timezone: string; // default Asia/Kolkata
  days: string[]; // ['MON','TUE','WED','THU','FRI','SAT','SUN']
}

export interface Vehicle {
  id: string;
  ownerId: string;
  displayName: string;
  plateOrTag?: string;
  driverId?: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  ownerPhone?: string | null;
  pairingStatus: PairingStatus;
  trackingStatus: TrackingStatus;
  driverControlState: DriverControlState;
  ownerMonitoringPaused: boolean;
  activeDestinationId?: string | null;
  lastPairingCodeId?: string | null;
  updateIntervalSec: number;
  smsIntervalMin: number;
  reconnectRequestedAt?: number | null;
  currentLocation?: VehicleLocation | null;
  health?: VehicleHealth | null;
  alertConfig?: VehicleAlertConfig;
  schedule?: VehicleSchedule;
  authorizedViewerUids: string[];
  authorizedAdminUids: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PairingCode {
  id: string;
  code: string;
  vehicleId: string;
  vehicleName: string;
  ownerId: string;
  ownerName: string;
  ownerPhone?: string;
  expiresAt: number;
  used: boolean;
  usedByDriverId?: string | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Destination {
  id: string;
  vehicleId: string;
  ownerId: string;
  name: string;
  address?: string;
  lat: number;
  lng: number;
  alertRadiusKm: number;
  isActive: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TripPoint {
  lat: number;
  lng: number;
  ts: number;
  speed?: number | null;
  accuracy?: number;
}

export interface Trip {
  id: string;
  vehicleId: string;
  ownerId: string;
  driverId?: string | null;
  driverName?: string | null;
  vehicleName: string;
  startTime: number;
  endTime?: number | null;
  status: 'ACTIVE' | 'COMPLETED';
  distanceKm: number;
  durationSec: number;
  stopsCount: number;
  destinationName?: string;
  communicationMethod?: string;
  points: TripPoint[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuthorizedUserAccess {
  id: string;
  vehicleId: string;
  ownerId: string;
  inviteEmail: string;
  userId?: string | null;
  displayName?: string | null;
  role: 'ADMIN' | 'VIEWER';
  status: 'INVITED' | 'ACTIVE' | 'REVOKED';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type NotificationType =
  | 'PROXIMITY'
  | 'ARRIVAL'
  | 'DEPARTURE'
  | 'SOS'
  | 'LOW_BATTERY'
  | 'CONNECTION_LOSS'
  | 'PAIRING'
  | 'SMS_IMPORT';

export type NotificationChannel = 'PUSH' | 'SMS' | 'LOCAL';

export type NotificationDeliveryStatus =
  | 'LOCAL_DISPLAYED'
  | 'SUBMITTED'
  | 'ACCEPTED'
  | 'DELIVERED'
  | 'FAILED'
  | 'UNKNOWN';

export interface NotificationRecord {
  id: string;
  ownerId: string;
  vehicleId: string;
  vehicleName: string;
  destinationName?: string;
  type: NotificationType;
  message: string;
  distanceKm?: number | null;
  channel: NotificationChannel;
  deliveryStatus: NotificationDeliveryStatus;
  read: boolean;
  createdAt?: Timestamp;
}

export interface OfflineQueuedLocation {
  id: string;
  vehicleId: string;
  location: VehicleLocation;
  batteryLevel?: number | null;
  queuedAt: number;
}

export type DriverThemeId =
  | 'standard'
  | 'notes'
  | 'notepad'
  | 'calculator'
  | 'light'
  | 'dark';

export type LauncherIconId =
  | 'shield-pin'
  | 'compass-route'
  | 'fleet-radar'
  | 'minimal-mono'
  | 'vehicle-pulse';

export interface DriverAppearancePrefs {
  theme: DriverThemeId;
  launcherName: string;
  launcherIcon: LauncherIconId;
}

export const DEFAULT_ALERT_CONFIG: VehicleAlertConfig = {
  radiusKm: 5,
  thresholdsKm: [10, 5, 2, 1],
  arrivalRadiusMeters: 250,
  pushEnabled: true,
  smsEnabled: false,
  arrivalAlerts: true,
  departureAlerts: true,
  proximityAlerts: true,
  sosAlerts: true,
  lowBatteryAlerts: true,
  connectionLossAlerts: true,
};

export const DEFAULT_SCHEDULE: VehicleSchedule = {
  enabled: true,
  startTime: '09:00',
  endTime: '16:00',
  timezone: 'Asia/Kolkata',
  days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
};

export const DEFAULT_DRIVER_APPEARANCE: DriverAppearancePrefs = {
  theme: 'standard',
  launcherName: 'NotePad',
  launcherIcon: 'shield-pin',
};
