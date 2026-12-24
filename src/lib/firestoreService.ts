import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_ALERT_CONFIG,
  DEFAULT_SCHEDULE,
  type AuthorizedUserAccess,
  type Destination,
  type DriverControlState,
  type NotificationChannel,
  type NotificationDeliveryStatus,
  type NotificationRecord,
  type NotificationType,
  type OperatingMode,
  type PairingCode,
  type TrackingStatus,
  type Trip,
  type TripPoint,
  type UserProfile,
  type Vehicle,
  type VehicleAlertConfig,
  type VehicleHealth,
  type VehicleLocation,
  type VehicleSchedule,
} from '../types/tracker';
import { db, handleFirestoreError, OperationType } from './firebase';

function makeSafeId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function generateSecureCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `SVT-${token}`;
}

function clampStr(val: string | undefined | null, maxLen: number): string {
  if (!val) return '';
  return val.trim().slice(0, maxLen);
}

// ============================================================================
// User Profile
// ============================================================================
export async function upsertUserProfile(profile: {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  preferredMode: OperatingMode;
}): Promise<void> {
  const path = `users/${profile.uid}`;
  try {
    const ref = doc(db, 'users', profile.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        displayName: clampStr(profile.displayName, 100) || 'User',
        email: clampStr(profile.email, 200),
        phone: clampStr(profile.phone, 32),
        preferredMode: profile.preferredMode,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: profile.uid,
        email: clampStr(profile.email, 200),
        displayName: clampStr(profile.displayName, 100) || 'User',
        phone: clampStr(profile.phone, 32),
        preferredMode: profile.preferredMode,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// ============================================================================
// Multi-Vehicle Management
// ============================================================================
export async function createVehicle(params: {
  ownerId: string;
  displayName: string;
  plateOrTag?: string;
  driverName?: string;
  driverPhone?: string;
  ownerPhone?: string;
  updateIntervalSec?: number;
  smsIntervalMin?: number;
}): Promise<string> {
  const vehicleId = makeSafeId('veh');
  const path = `vehicles/${vehicleId}`;
  try {
    await setDoc(doc(db, 'vehicles', vehicleId), {
      ownerId: params.ownerId,
      displayName: clampStr(params.displayName, 80) || 'Unnamed Vehicle',
      plateOrTag: clampStr(params.plateOrTag, 40),
      driverId: null,
      driverName: clampStr(params.driverName, 80),
      driverPhone: clampStr(params.driverPhone, 32),
      ownerPhone: clampStr(params.ownerPhone, 32),
      pairingStatus: 'UNPAIRED',
      trackingStatus: 'STOPPED',
      driverControlState: 'STOPPED',
      ownerMonitoringPaused: false,
      activeDestinationId: null,
      lastPairingCodeId: null,
      updateIntervalSec: Math.min(3600, Math.max(5, params.updateIntervalSec ?? 30)),
      smsIntervalMin: Math.min(120, Math.max(1, params.smsIntervalMin ?? 5)),
      reconnectRequestedAt: null,
      currentLocation: null,
      health: null,
      alertConfig: DEFAULT_ALERT_CONFIG,
      schedule: DEFAULT_SCHEDULE,
      authorizedViewerUids: [],
      authorizedAdminUids: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return vehicleId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Rename vehicle and propagate display name to trips and notifications without changing internal vehicleId.
 */
export async function updateVehicleDetails(
  vehicleId: string,
  ownerId: string,
  updates: {
    displayName?: string;
    plateOrTag?: string;
    driverName?: string;
    driverPhone?: string;
    ownerPhone?: string;
    updateIntervalSec?: number;
    smsIntervalMin?: number;
  }
): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) {
      payload.displayName = clampStr(updates.displayName, 80) || 'Vehicle';
    }
    if (updates.plateOrTag !== undefined) payload.plateOrTag = clampStr(updates.plateOrTag, 40);
    if (updates.driverName !== undefined) payload.driverName = clampStr(updates.driverName, 80);
    if (updates.driverPhone !== undefined) payload.driverPhone = clampStr(updates.driverPhone, 32);
    if (updates.ownerPhone !== undefined) payload.ownerPhone = clampStr(updates.ownerPhone, 32);
    if (updates.updateIntervalSec !== undefined) {
      payload.updateIntervalSec = Math.min(3600, Math.max(5, updates.updateIntervalSec));
    }
    if (updates.smsIntervalMin !== undefined) {
      payload.smsIntervalMin = Math.min(120, Math.max(1, updates.smsIntervalMin));
    }
    await updateDoc(doc(db, 'vehicles', vehicleId), payload);

    // Propagate renamed display name to recent trips & notifications
    if (updates.displayName) {
      const cleanName = clampStr(updates.displayName, 80);
      const batch = writeBatch(db);
      let ops = 0;

      const tripsSnap = await getDocs(
        query(collection(db, 'vehicles', vehicleId, 'trips'), limit(30))
      );
      tripsSnap.forEach((d) => {
        batch.update(d.ref, { vehicleName: cleanName, updatedAt: serverTimestamp() });
        ops++;
      });

      const notifSnap = await getDocs(
        query(collection(db, 'notifications'), where('ownerId', '==', ownerId), limit(100))
      );
      notifSnap.forEach((d) => {
        if (d.data().vehicleId === vehicleId) {
          batch.update(d.ref, { vehicleName: cleanName });
          ops++;
        }
      });

      if (ops > 0) {
        await batch.commit();
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateVehicleTrackingState(
  vehicleId: string,
  trackingStatus: TrackingStatus
): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    await updateDoc(doc(db, 'vehicles', vehicleId), {
      trackingStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateVehicleOwnerMonitoring(
  vehicleId: string,
  ownerMonitoringPaused: boolean
): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    await updateDoc(doc(db, 'vehicles', vehicleId), {
      ownerMonitoringPaused,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function requestOneTapConnectAndTrack(vehicleId: string): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    await updateDoc(doc(db, 'vehicles', vehicleId), {
      reconnectRequestedAt: Date.now(),
      ownerMonitoringPaused: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function applyMasterControlToVehicles(
  vehicles: Vehicle[],
  action: 'PAUSE_ALL' | 'RESUME_ALL' | 'STOP_ALL'
): Promise<void> {
  const path = 'vehicles';
  try {
    const batch = writeBatch(db);
    let count = 0;
    for (const v of vehicles) {
      if (v.trackingStatus === 'DISABLED') continue;
      const ref = doc(db, 'vehicles', v.id);
      if (action === 'PAUSE_ALL') {
        batch.update(ref, { trackingStatus: 'PAUSED', updatedAt: serverTimestamp() });
        count++;
      } else if (action === 'RESUME_ALL') {
        if (v.pairingStatus === 'PAIRED' && v.driverControlState !== 'REVOKED') {
          batch.update(ref, {
            trackingStatus: 'LIVE',
            ownerMonitoringPaused: false,
            reconnectRequestedAt: Date.now(),
            updatedAt: serverTimestamp(),
          });
          count++;
        }
      } else if (action === 'STOP_ALL') {
        batch.update(ref, {
          trackingStatus: 'STOPPED',
          ownerMonitoringPaused: true,
          updatedAt: serverTimestamp(),
        });
        count++;
      }
    }
    if (count > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateVehicleAlertConfig(
  vehicleId: string,
  alertConfig: VehicleAlertConfig
): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    await updateDoc(doc(db, 'vehicles', vehicleId), {
      alertConfig: {
        ...alertConfig,
        thresholdsKm: alertConfig.thresholdsKm.slice(0, 10),
      },
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateVehicleSchedule(
  vehicleId: string,
  schedule: VehicleSchedule
): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    await updateDoc(doc(db, 'vehicles', vehicleId), {
      schedule: {
        ...schedule,
        days: schedule.days.slice(0, 7),
      },
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function revokeVehiclePairing(vehicleId: string): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    await updateDoc(doc(db, 'vehicles', vehicleId), {
      driverId: null,
      pairingStatus: 'REVOKED',
      trackingStatus: 'STOPPED',
      driverControlState: 'REVOKED',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVehicle(vehicleId: string): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    await deleteDoc(doc(db, 'vehicles', vehicleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function applySmsLocationToVehicle(
  vehicleId: string,
  location: VehicleLocation
): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    await updateDoc(doc(db, 'vehicles', vehicleId), {
      currentLocation: location,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// Secure Pairing Codes (Atomic Batch Claim)
// ============================================================================
export async function createPairingCode(params: {
  vehicle: Vehicle;
  ownerName: string;
  ownerPhone?: string;
  expiryMinutes?: number;
}): Promise<PairingCode> {
  const code = generateSecureCode();
  const codeId = code.replace(/[^A-Z0-9]/g, '');
  const safeMins = Math.min(60, Math.max(5, Math.round(params.expiryMinutes ?? 15)));
  const expiresAt = Date.now() + safeMins * 60 * 1000;
  const path = `pairingCodes/${codeId}`;

  try {
    await setDoc(doc(db, 'pairingCodes', codeId), {
      code,
      vehicleId: params.vehicle.id,
      vehicleName: clampStr(params.vehicle.displayName, 80),
      ownerId: params.vehicle.ownerId,
      ownerName: clampStr(params.ownerName, 100) || 'Fleet Owner',
      ownerPhone: clampStr(params.ownerPhone || params.vehicle.ownerPhone, 32),
      expiresAt,
      used: false,
      usedByDriverId: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: codeId,
      code,
      vehicleId: params.vehicle.id,
      vehicleName: params.vehicle.displayName,
      ownerId: params.vehicle.ownerId,
      ownerName: params.ownerName,
      ownerPhone: params.ownerPhone || params.vehicle.ownerPhone || '',
      expiresAt,
      used: false,
      usedByDriverId: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokePairingCode(codeId: string): Promise<void> {
  const normalized = codeId.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 6) return;
  const path = `pairingCodes/${normalized}`;
  try {
    await updateDoc(doc(db, 'pairingCodes', normalized), {
      used: true,
      expiresAt: Date.now() - 1000,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function lookupPairingCode(rawCode: string): Promise<PairingCode | null> {
  const normalized = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 6) return null;
  const path = `pairingCodes/${normalized}`;
  try {
    const snap = await getDoc(doc(db, 'pairingCodes', normalized));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<PairingCode, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function claimPairingCodeAtomic(params: {
  pairingCode: PairingCode;
  driverUid: string;
  driverName: string;
  driverPhone?: string;
}): Promise<void> {
  const { pairingCode, driverUid, driverName, driverPhone } = params;
  const codeId = pairingCode.id.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const codePath = `pairingCodes/${codeId}`;
  const vehiclePath = `vehicles/${pairingCode.vehicleId}`;

  try {
    await runTransaction(db, async (tx) => {
      const codeRef = doc(db, 'pairingCodes', codeId);
      const vehicleRef = doc(db, 'vehicles', pairingCode.vehicleId);

      // Only read pairingCode inside the transaction — drivers are intentionally denied
      // read access to unpaired vehicle documents until pairing completes atomically.
      const codeSnap = await tx.get(codeRef);
      if (!codeSnap.exists()) {
        throw new Error('Pairing code not found. Please request a new code from the vehicle owner.');
      }

      const freshCode = codeSnap.data() as Omit<PairingCode, 'id'>;
      if (freshCode.used) {
        throw new Error('This pairing code has already been used or revoked.');
      }
      if (freshCode.expiresAt <= Date.now()) {
        throw new Error('This pairing code has expired. Please ask the vehicle owner for a new code.');
      }
      if (freshCode.vehicleId !== pairingCode.vehicleId) {
        throw new Error('Pairing code does not match the assigned vehicle.');
      }

      tx.update(codeRef, {
        used: true,
        usedByDriverId: driverUid,
        updatedAt: serverTimestamp(),
      });

      tx.update(vehicleRef, {
        driverId: driverUid,
        driverName: clampStr(driverName, 80) || 'Driver',
        driverPhone: clampStr(driverPhone, 32),
        pairingStatus: 'PAIRED',
        driverControlState: 'ACTIVE',
        trackingStatus: 'STOPPED',
        lastPairingCodeId: codeId,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    // Re-throw clear domain validation messages directly; wrap Firestore errors with diagnostics.
    if (
      error instanceof Error &&
      (error.message.includes('Pairing code not found') ||
        error.message.includes('already been used') ||
        error.message.includes('has expired') ||
        error.message.includes('does not match'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `${codePath} + ${vehiclePath}`);
  }

  // Send owner pairing notification separately so a transient notification error
  // can never roll back or falsely report a completed atomic pairing as failed.
  try {
    await createNotification({
      ownerId: pairingCode.ownerId,
      vehicleId: pairingCode.vehicleId,
      vehicleName: pairingCode.vehicleName,
      type: 'PAIRING',
      message: `${clampStr(driverName, 60) || 'Driver'} paired their smartphone with ${pairingCode.vehicleName}.`,
      channel: 'PUSH',
      deliveryStatus: 'LOCAL_DISPLAYED',
    });
  } catch (notifError) {
    console.warn('Pairing succeeded, but owner notification failed to log:', notifError);
  }
}

// ============================================================================
// Driver Telemetry & Consent Controls
// ============================================================================
export async function pushDriverTelemetry(params: {
  vehicleId: string;
  location?: VehicleLocation | null;
  health?: VehicleHealth | null;
  driverControlState?: DriverControlState;
  trackingStatus?: TrackingStatus;
  pairingStatus?: 'PAIRED' | 'REVOKED';
}): Promise<void> {
  const path = `vehicles/${params.vehicleId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (params.location !== undefined) payload.currentLocation = params.location;
    if (params.health !== undefined) payload.health = params.health;
    if (params.driverControlState !== undefined) {
      payload.driverControlState = params.driverControlState;
    }
    if (params.trackingStatus !== undefined) payload.trackingStatus = params.trackingStatus;
    if (params.pairingStatus !== undefined) payload.pairingStatus = params.pairingStatus;

    await updateDoc(doc(db, 'vehicles', params.vehicleId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// Owner-Only Dynamic Destinations
// ============================================================================
export async function saveDestination(params: {
  vehicleId: string;
  ownerId: string;
  destinationId?: string;
  name: string;
  address?: string;
  lat: number;
  lng: number;
  alertRadiusKm: number;
  setActive?: boolean;
}): Promise<string> {
  const destId = params.destinationId || makeSafeId('dest');
  const path = `vehicles/${params.vehicleId}/destinations/${destId}`;
  try {
    const ref = doc(db, 'vehicles', params.vehicleId, 'destinations', destId);
    const snap = params.destinationId ? await getDoc(ref) : null;
    if (snap && snap.exists()) {
      await updateDoc(ref, {
        name: clampStr(params.name, 100) || 'Destination',
        address: clampStr(params.address, 240),
        lat: params.lat,
        lng: params.lng,
        alertRadiusKm: Math.min(500, Math.max(0.1, params.alertRadiusKm)),
        isActive: params.setActive ?? true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        vehicleId: params.vehicleId,
        ownerId: params.ownerId,
        name: clampStr(params.name, 100) || 'Destination',
        address: clampStr(params.address, 240),
        lat: params.lat,
        lng: params.lng,
        alertRadiusKm: Math.min(500, Math.max(0.1, params.alertRadiusKm)),
        isActive: params.setActive ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (params.setActive) {
      await setActiveDestination(params.vehicleId, destId);
    }
    return destId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setActiveDestination(
  vehicleId: string,
  destinationId: string | null
): Promise<void> {
  const path = `vehicles/${vehicleId}`;
  try {
    const destSnap = await getDocs(
      query(collection(db, 'vehicles', vehicleId, 'destinations'), limit(50))
    );
    const batch = writeBatch(db);
    destSnap.forEach((d) => {
      batch.update(d.ref, {
        isActive: d.id === destinationId,
        updatedAt: serverTimestamp(),
      });
    });
    batch.update(doc(db, 'vehicles', vehicleId), {
      activeDestinationId: destinationId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDestination(
  vehicleId: string,
  destinationId: string,
  wasActive: boolean
): Promise<void> {
  const path = `vehicles/${vehicleId}/destinations/${destinationId}`;
  try {
    await deleteDoc(doc(db, 'vehicles', vehicleId, 'destinations', destinationId));
    if (wasActive) {
      await updateDoc(doc(db, 'vehicles', vehicleId), {
        activeDestinationId: null,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Trips & History
// ============================================================================
export async function startVehicleTrip(params: {
  vehicle: Vehicle;
  driverId: string;
  driverName?: string;
  initialPoint?: TripPoint;
  communicationMethod?: string;
}): Promise<string> {
  const tripId = makeSafeId('trip');
  const path = `vehicles/${params.vehicle.id}/trips/${tripId}`;
  try {
    await setDoc(doc(db, 'vehicles', params.vehicle.id, 'trips', tripId), {
      vehicleId: params.vehicle.id,
      ownerId: params.vehicle.ownerId,
      driverId: params.driverId,
      driverName: clampStr(params.driverName || params.vehicle.driverName, 80),
      vehicleName: clampStr(params.vehicle.displayName, 80),
      startTime: Date.now(),
      endTime: null,
      status: 'ACTIVE',
      distanceKm: 0,
      durationSec: 0,
      stopsCount: 0,
      destinationName: '',
      communicationMethod: clampStr(params.communicationMethod || 'Firebase Internet', 40),
      points: params.initialPoint ? [params.initialPoint] : [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return tripId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateActiveTrip(params: {
  vehicleId: string;
  tripId: string;
  points: TripPoint[];
  distanceKm: number;
  durationSec: number;
  stopsCount: number;
  status?: 'ACTIVE' | 'COMPLETED';
  endTime?: number | null;
  communicationMethod?: string;
}): Promise<void> {
  const path = `vehicles/${params.vehicleId}/trips/${params.tripId}`;
  try {
    const payload: Record<string, unknown> = {
      points: params.points.slice(-150),
      distanceKm: Number(Math.max(0, params.distanceKm).toFixed(3)),
      durationSec: Math.max(0, Math.round(params.durationSec)),
      stopsCount: Math.max(0, Math.round(params.stopsCount)),
      updatedAt: serverTimestamp(),
    };
    if (params.status) payload.status = params.status;
    if (params.endTime !== undefined) payload.endTime = params.endTime;
    if (params.communicationMethod) {
      payload.communicationMethod = clampStr(params.communicationMethod, 40);
    }
    await updateDoc(doc(db, 'vehicles', params.vehicleId, 'trips', params.tripId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listVehicleTrips(vehicleId: string): Promise<Trip[]> {
  const path = `vehicles/${vehicleId}/trips`;
  try {
    const snap = await getDocs(
      query(collection(db, 'vehicles', vehicleId, 'trips'), orderBy('startTime', 'desc'), limit(50))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Trip, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteVehicleTrip(vehicleId: string, tripId: string): Promise<void> {
  const path = `vehicles/${vehicleId}/trips/${tripId}`;
  try {
    await deleteDoc(doc(db, 'vehicles', vehicleId, 'trips', tripId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Notifications & SOS
// ============================================================================
export async function createNotification(params: {
  ownerId: string;
  vehicleId: string;
  vehicleName: string;
  destinationName?: string;
  type: NotificationType;
  message: string;
  distanceKm?: number | null;
  channel: NotificationChannel;
  deliveryStatus: NotificationDeliveryStatus;
}): Promise<string> {
  const id = makeSafeId('notif');
  const path = `notifications/${id}`;
  try {
    await setDoc(doc(db, 'notifications', id), {
      ownerId: params.ownerId,
      vehicleId: params.vehicleId,
      vehicleName: clampStr(params.vehicleName, 80) || 'Vehicle',
      destinationName: clampStr(params.destinationName, 100),
      type: params.type,
      message: clampStr(params.message, 320),
      distanceKm: params.distanceKm ?? null,
      channel: params.channel,
      deliveryStatus: params.deliveryStatus,
      read: false,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteNotification(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await deleteDoc(doc(db, 'notifications', notificationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Authorized Users (Owner / Admin / Viewer RBAC)
// ============================================================================
export async function addAuthorizedUser(params: {
  vehicle: Vehicle;
  inviteEmail: string;
  userId?: string;
  displayName?: string;
  role: 'ADMIN' | 'VIEWER';
}): Promise<void> {
  const accessId = makeSafeId('acc');
  const path = `vehicles/${params.vehicle.id}/authorizedUsers/${accessId}`;
  try {
    const cleanUid = clampStr(params.userId, 128);
    await setDoc(doc(db, 'vehicles', params.vehicle.id, 'authorizedUsers', accessId), {
      vehicleId: params.vehicle.id,
      ownerId: params.vehicle.ownerId,
      inviteEmail: clampStr(params.inviteEmail.toLowerCase(), 200),
      userId: cleanUid || null,
      displayName: clampStr(params.displayName, 100),
      role: params.role,
      status: cleanUid ? 'ACTIVE' : 'INVITED',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (cleanUid) {
      const nextAdmins = new Set(params.vehicle.authorizedAdminUids);
      const nextViewers = new Set(params.vehicle.authorizedViewerUids);
      if (params.role === 'ADMIN') {
        nextAdmins.add(cleanUid);
        nextViewers.delete(cleanUid);
      } else {
        nextViewers.add(cleanUid);
        nextAdmins.delete(cleanUid);
      }
      await updateDoc(doc(db, 'vehicles', params.vehicle.id), {
        authorizedAdminUids: Array.from(nextAdmins).slice(0, 10),
        authorizedViewerUids: Array.from(nextViewers).slice(0, 20),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listAuthorizedUsers(vehicleId: string): Promise<AuthorizedUserAccess[]> {
  const path = `vehicles/${vehicleId}/authorizedUsers`;
  try {
    const snap = await getDocs(
      query(collection(db, 'vehicles', vehicleId, 'authorizedUsers'), limit(30))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AuthorizedUserAccess, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function revokeAuthorizedUser(
  vehicle: Vehicle,
  access: AuthorizedUserAccess
): Promise<void> {
  const path = `vehicles/${vehicle.id}/authorizedUsers/${access.id}`;
  try {
    await deleteDoc(doc(db, 'vehicles', vehicle.id, 'authorizedUsers', access.id));
    if (access.userId) {
      const nextAdmins = vehicle.authorizedAdminUids.filter((u) => u !== access.userId);
      const nextViewers = vehicle.authorizedViewerUids.filter((u) => u !== access.userId);
      await updateDoc(doc(db, 'vehicles', vehicle.id), {
        authorizedAdminUids: nextAdmins,
        authorizedViewerUids: nextViewers,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Export CSV Utility
// ============================================================================
export function exportTripsToCsv(trips: Trip[]): void {
  const header = [
    'Trip ID',
    'Vehicle Name',
    'Driver Name',
    'Status',
    'Start Time',
    'End Time',
    'Distance (km)',
    'Duration (min)',
    'Stops',
    'Communication',
    'GPS Samples',
  ];
  const rows = trips.map((t) => [
    t.id,
    `"${(t.vehicleName || '').replace(/"/g, '""')}"`,
    `"${(t.driverName || 'Unassigned').replace(/"/g, '""')}"`,
    t.status,
    new Date(t.startTime).toISOString(),
    t.endTime ? new Date(t.endTime).toISOString() : '',
    t.distanceKm.toFixed(2),
    Math.round(t.durationSec / 60).toString(),
    t.stopsCount.toString(),
    `"${(t.communicationMethod || 'Firebase').replace(/"/g, '""')}"`,
    t.points.length.toString(),
  ]);
  const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `smart-vehicle-trips-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
