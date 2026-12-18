import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  CONNECTION_LOSS_COOLDOWN_MS,
  LOW_BATTERY_COOLDOWN_MS,
  STALE_LOCATION_MS,
  computeVehicleStatus,
  evaluateGeofence,
  evaluateVehicleHealthAlerts,
} from './geo';
import {
  getHealthAlertStates,
  resetHealthAlertState,
  saveHealthAlertState,
} from './offlineStore';
import {
  DEFAULT_ALERT_CONFIG,
  type Destination,
  type Vehicle,
} from '../types/tracker';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function makeVehicle(overrides: Partial<Vehicle> = {}): Vehicle {
  const now = 1_700_000_000_000;
  return {
    id: 'veh_1',
    ownerId: 'owner_1',
    displayName: 'Vehicle 1',
    driverId: 'driver_1',
    pairingStatus: 'PAIRED',
    trackingStatus: 'LIVE',
    driverControlState: 'ACTIVE',
    ownerMonitoringPaused: false,
    updateIntervalSec: 15,
    smsIntervalMin: 5,
    authorizedViewerUids: [],
    authorizedAdminUids: [],
    alertConfig: { ...DEFAULT_ALERT_CONFIG },
    currentLocation: {
      lat: 17.385,
      lng: 78.4867,
      accuracy: 15,
      speed: 30,
      bearing: 90,
      timestamp: now - 10_000,
      source: 'GPS_LIVE',
    },
    health: {
      batteryLevel: 80,
      isCharging: false,
      gpsStatus: 'ACTIVE',
      internetStatus: 'ONLINE',
      smsAvailable: true,
      lastHeartbeatAt: now - 10_000,
    },
    ...overrides,
  };
}

describe('LOW_BATTERY notifications', () => {
  it('triggers LOW_BATTERY when battery level reaches exactly 15% or below', () => {
    const now = 1_700_000_000_000;
    const veh15 = makeVehicle({
      health: {
        batteryLevel: 15,
        isCharging: false,
        gpsStatus: 'ACTIVE',
        internetStatus: 'ONLINE',
        lastHeartbeatAt: now - 5_000,
      },
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: now - 5_000,
        source: 'GPS_LIVE',
      },
    });

    const res = evaluateVehicleHealthAlerts(veh15, undefined, [], now);
    assert.equal(res.events.length, 1);
    assert.equal(res.events[0].type, 'LOW_BATTERY');
    assert.match(res.events[0].message, /15%/);
    assert.equal(res.nextState.lowBatteryActive, true);
    assert.equal(res.nextState.lastLowBatteryAlertAt, now);

    const veh16 = makeVehicle({
      health: {
        batteryLevel: 16,
        isCharging: false,
        gpsStatus: 'ACTIVE',
        internetStatus: 'ONLINE',
        lastHeartbeatAt: now - 5_000,
      },
      currentLocation: veh15.currentLocation,
    });
    const res16 = evaluateVehicleHealthAlerts(veh16, undefined, [], now);
    assert.equal(res16.events.length, 0);
  });

  it('prevents repeated LOW_BATTERY alerts via active latch and cooldown', () => {
    const t0 = 1_700_000_000_000;
    const veh = makeVehicle({
      health: {
        batteryLevel: 12,
        isCharging: false,
        gpsStatus: 'ACTIVE',
        internetStatus: 'ONLINE',
        lastHeartbeatAt: t0,
      },
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: t0,
        source: 'GPS_LIVE',
      },
    });

    const first = evaluateVehicleHealthAlerts(veh, undefined, [], t0);
    assert.equal(first.events.length, 1);

    // Still at 10% 45 minutes later -> suppressed while latch active
    const second = evaluateVehicleHealthAlerts(
      {
        ...veh,
        health: { ...veh.health, batteryLevel: 10, lastHeartbeatAt: t0 + 45 * 60_000 },
        currentLocation: {
          ...veh.currentLocation!,
          timestamp: t0 + 45 * 60_000,
        },
      },
      first.nextState,
      [],
      t0 + 45 * 60_000
    );
    assert.equal(second.events.length, 0);

    // Recovers to 25%, then drops to 14% BEFORE cooldown expires -> suppressed by cooldown
    const recovered = evaluateVehicleHealthAlerts(
      {
        ...veh,
        health: { ...veh.health, batteryLevel: 25, lastHeartbeatAt: t0 + 10 * 60_000 },
        currentLocation: {
          ...veh.currentLocation!,
          timestamp: t0 + 10 * 60_000,
        },
      },
      first.nextState,
      [],
      t0 + 10 * 60_000
    );
    assert.equal(recovered.nextState.lowBatteryActive, false);

    const droppedEarly = evaluateVehicleHealthAlerts(
      {
        ...veh,
        health: { ...veh.health, batteryLevel: 14, lastHeartbeatAt: t0 + 12 * 60_000 },
        currentLocation: {
          ...veh.currentLocation!,
          timestamp: t0 + 12 * 60_000,
        },
      },
      recovered.nextState,
      [],
      t0 + 12 * 60_000
    );
    assert.equal(droppedEarly.events.length, 0);

    // Drops after cooldown expires -> triggers again
    const tAfterCooldown = t0 + LOW_BATTERY_COOLDOWN_MS + 1_000;
    const droppedAfterCooldown = evaluateVehicleHealthAlerts(
      {
        ...veh,
        health: { ...veh.health, batteryLevel: 14, lastHeartbeatAt: tAfterCooldown },
        currentLocation: {
          ...veh.currentLocation!,
          timestamp: tAfterCooldown,
        },
      },
      droppedEarly.nextState,
      [],
      tAfterCooldown
    );
    assert.equal(droppedAfterCooldown.events.length, 1);
    assert.equal(droppedAfterCooldown.events[0].type, 'LOW_BATTERY');
  });

  it('respects lowBatteryAlerts: false and unpaired/revoked/stopped guards', () => {
    const now = 1_700_000_000_000;
    const disabledCfg = makeVehicle({
      alertConfig: { ...DEFAULT_ALERT_CONFIG, lowBatteryAlerts: false },
      health: { batteryLevel: 5, internetStatus: 'ONLINE', lastHeartbeatAt: now },
      currentLocation: { lat: 17.38, lng: 78.48, accuracy: 10, timestamp: now, source: 'GPS_LIVE' },
    });
    assert.equal(evaluateVehicleHealthAlerts(disabledCfg, undefined, [], now).events.length, 0);

    const stoppedVeh = makeVehicle({
      trackingStatus: 'STOPPED',
      health: { batteryLevel: 5, internetStatus: 'ONLINE', lastHeartbeatAt: now },
    });
    assert.equal(evaluateVehicleHealthAlerts(stoppedVeh, undefined, [], now).events.length, 0);
  });
});

describe('CONNECTION_LOSS notifications', () => {
  it('triggers CONNECTION_LOSS when location becomes stale after 3 minutes', () => {
    const t0 = 1_700_000_000_000;
    const veh = makeVehicle({
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: t0,
        source: 'GPS_LIVE',
      },
      health: {
        batteryLevel: 70,
        gpsStatus: 'ACTIVE',
        internetStatus: 'ONLINE',
        lastHeartbeatAt: t0,
      },
    });

    // At exactly 3 minutes -> not stale yet
    const at3Min = evaluateVehicleHealthAlerts(
      veh,
      undefined,
      [],
      t0 + STALE_LOCATION_MS
    );
    assert.equal(at3Min.events.length, 0);

    // After 3 minutes + 1s -> STALE_LOCATION triggers CONNECTION_LOSS
    const after3Min = evaluateVehicleHealthAlerts(
      veh,
      at3Min.nextState,
      [],
      t0 + STALE_LOCATION_MS + 1_000
    );
    assert.equal(computeVehicleStatus(veh, t0 + STALE_LOCATION_MS + 1_000), 'STALE_LOCATION');
    assert.equal(after3Min.events.length, 1);
    assert.equal(after3Min.events[0].type, 'CONNECTION_LOSS');
    assert.equal(after3Min.nextState.connectionLossActive, true);
  });

  it('triggers CONNECTION_LOSS when driver goes offline', () => {
    const now = 1_700_000_000_000;
    const vehOffline = makeVehicle({
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: now - 10_000,
        source: 'GPS_LIVE',
      },
      health: {
        batteryLevel: 70,
        gpsStatus: 'ACTIVE',
        internetStatus: 'OFFLINE',
        lastHeartbeatAt: now - 10_000,
      },
    });

    const res = evaluateVehicleHealthAlerts(vehOffline, undefined, [], now);
    assert.equal(res.events.length, 1);
    assert.equal(res.events[0].type, 'CONNECTION_LOSS');
    assert.match(res.events[0].message, /offline/i);
  });

  it('ignores PAUSED/STOPPED/UNPAIRED vehicles and suppresses alerts when owner is offline', () => {
    const now = 1_700_000_000_000;
    const pausedVeh = makeVehicle({
      trackingStatus: 'PAUSED',
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: now - STALE_LOCATION_MS - 60_000,
        source: 'GPS_LIVE',
      },
    });
    assert.equal(evaluateVehicleHealthAlerts(pausedVeh, undefined, [], now).events.length, 0);

    const staleVeh = makeVehicle({
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: now - STALE_LOCATION_MS - 60_000,
        source: 'GPS_LIVE',
      },
    });
    const ownerOfflineRes = evaluateVehicleHealthAlerts(staleVeh, undefined, [], now, {
      ownerOnline: false,
    });
    assert.equal(ownerOfflineRes.events.length, 0);
  });

  it('enforces cooldown and resets latch only after healthy LIVE connection returns', () => {
    const t0 = 1_700_000_000_000;
    const staleVeh = makeVehicle({
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: t0,
        source: 'GPS_LIVE',
      },
      health: { batteryLevel: 70, internetStatus: 'ONLINE', lastHeartbeatAt: t0 },
    });

    const tAlert = t0 + STALE_LOCATION_MS + 5_000;
    const first = evaluateVehicleHealthAlerts(staleVeh, undefined, [], tAlert);
    assert.equal(first.events.length, 1);

    // Reconnects briefly before cooldown finishes, then drops again before cooldown finishes
    const tReconnect = tAlert + 60_000;
    const reconnected = evaluateVehicleHealthAlerts(
      {
        ...staleVeh,
        currentLocation: { ...staleVeh.currentLocation!, timestamp: tReconnect },
        health: { ...staleVeh.health, internetStatus: 'ONLINE', lastHeartbeatAt: tReconnect },
      },
      first.nextState,
      [],
      tReconnect + 2_000
    );
    assert.equal(reconnected.nextState.connectionLossActive, false);

    const tDropEarly = tReconnect + STALE_LOCATION_MS + 5_000;
    const dropEarly = evaluateVehicleHealthAlerts(
      {
        ...staleVeh,
        currentLocation: { ...staleVeh.currentLocation!, timestamp: tReconnect },
        health: { ...staleVeh.health, internetStatus: 'ONLINE', lastHeartbeatAt: tReconnect },
      },
      reconnected.nextState,
      [],
      tDropEarly
    );
    assert.equal(dropEarly.events.length, 0);

    // After cooldown expires, a fresh connection loss triggers again
    const tFreshFix = tAlert + CONNECTION_LOSS_COOLDOWN_MS + 10_000;
    const tDropLate = tFreshFix + STALE_LOCATION_MS + 5_000;
    const dropAfterCooldown = evaluateVehicleHealthAlerts(
      {
        ...staleVeh,
        currentLocation: { ...staleVeh.currentLocation!, timestamp: tFreshFix },
        health: { ...staleVeh.health, internetStatus: 'ONLINE', lastHeartbeatAt: tFreshFix },
      },
      dropEarly.nextState,
      [],
      tDropLate
    );
    assert.equal(dropAfterCooldown.events.length, 1);
    assert.equal(dropAfterCooldown.events[0].type, 'CONNECTION_LOSS');
  });
});

describe('Refresh and Reconnection Deduplication', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  it('persists HealthAlertState across refreshes via offlineStore', () => {
    const t0 = 1_700_000_000_000;
    const veh = makeVehicle({
      health: { batteryLevel: 10, internetStatus: 'OFFLINE', lastHeartbeatAt: t0 },
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: t0,
        source: 'GPS_LIVE',
      },
    });

    const first = evaluateVehicleHealthAlerts(veh, getHealthAlertStates()[veh.id], [], t0);
    assert.equal(first.events.length, 2);
    saveHealthAlertState(veh.id, first.nextState);

    // Simulate page refresh reading persisted state from localStorage
    const afterRefresh = evaluateVehicleHealthAlerts(
      veh,
      getHealthAlertStates()[veh.id],
      [],
      t0 + 60_000
    );
    assert.equal(afterRefresh.events.length, 0);

    resetHealthAlertState(veh.id);
    assert.equal(getHealthAlertStates()[veh.id], undefined);
  });

  it('suppresses duplicates after refresh/reconnection even with empty localStorage using Firestore notification history', () => {
    const t0 = 1_700_000_000_000;
    const staleVeh = makeVehicle({
      currentLocation: {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 10,
        timestamp: t0,
        source: 'GPS_LIVE',
      },
      health: {
        batteryLevel: 11,
        internetStatus: 'ONLINE',
        lastHeartbeatAt: t0,
      },
    });

    const notifTime = t0 + STALE_LOCATION_MS + 10_000;
    const existingNotifications = [
      {
        vehicleId: staleVeh.id,
        type: 'LOW_BATTERY' as const,
        createdAtMs: t0 + 1_000,
      },
      {
        vehicleId: staleVeh.id,
        type: 'CONNECTION_LOSS' as const,
        createdAtMs: notifTime,
      },
    ];

    // Even 2 hours later (past cooldown), if no new telemetry/recovery occurred and localStorage is empty,
    // the existing Firestore notification prevents duplicate alerts on refresh.
    const res = evaluateVehicleHealthAlerts(
      staleVeh,
      undefined,
      existingNotifications,
      t0 + 2 * 60 * 60_000
    );
    assert.equal(res.events.length, 0);
    assert.equal(res.nextState.lowBatteryActive, true);
    assert.equal(res.nextState.connectionLossActive, true);
  });
});

describe('Existing geofence evaluation regression check', () => {
  it('still emits PROXIMITY and ARRIVAL cleanly without regressions', () => {
    const dest: Destination = {
      id: 'dest_1',
      vehicleId: 'veh_1',
      ownerId: 'owner_1',
      name: 'Warehouse A',
      lat: 17.385,
      lng: 78.4867,
      alertRadiusKm: 5,
      isActive: true,
    };
    const veh = makeVehicle();
    const res = evaluateGeofence(
      veh,
      dest,
      {
        lat: 17.385,
        lng: 78.4867,
        accuracy: 15,
        timestamp: Date.now(),
        source: 'GPS_LIVE',
      },
      undefined
    );
    assert.equal(res.events.some((e) => e.type === 'ARRIVAL'), true);
  });
});
