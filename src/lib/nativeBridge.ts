import { Capacitor, registerPlugin } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import type { BackgroundGeolocationPlugin, Location as BgLocation } from '@capacitor-community/background-geolocation';
import { ForegroundService } from '@capawesome-team/capacitor-android-foreground-service';
import { Geolocation } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Network } from '@capacitor/network';
import { PushNotifications, type PushNotificationSchema, type Token } from '@capacitor/push-notifications';
import type { VehicleLocation } from '../types/tracker';

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

export const OWNER_ALERT_CHANNEL_ID = 'smart-vehicle-alerts';

export function isNativePlatform(): boolean {
  try {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeAndroid(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android'
    );
  } catch {
    return false;
  }
}

export async function checkAndRequestNativeLocationPermissions(): Promise<{
  granted: boolean;
  message?: string;
}> {
  if (!isNativePlatform()) {
    return { granted: true };
  }
  try {
    const status = await Geolocation.checkPermissions();
    if (status.location === 'granted' || status.coarseLocation === 'granted') {
      return { granted: true };
    }
    const requested = await Geolocation.requestPermissions();
    const ok = requested.location === 'granted' || requested.coarseLocation === 'granted';
    return {
      granted: ok,
      message: ok
        ? undefined
        : 'Location permission was denied. Grant "Allow all the time" in Android App Settings for background tracking.',
    };
  } catch (err: unknown) {
    return {
      granted: false,
      message: err instanceof Error ? err.message : 'Unable to request native location permissions.',
    };
  }
}

export interface NativeBackgroundWatchHandle {
  watcherId: string;
}

export async function startNativeBackgroundLocationWatch(params: {
  vehicleName: string;
  distanceFilterMeters?: number;
  onLocation: (loc: VehicleLocation) => void;
  onError: (code: string, message: string) => void;
}): Promise<NativeBackgroundWatchHandle> {
  if (!isNativeAndroid()) {
    throw new Error('Native background geolocation is only available on Android/iOS builds.');
  }

  // Request Android 13+ notification permission so the foreground service notification can display
  try {
    await ForegroundService.requestPermissions();
  } catch {
    // Non-fatal if OS handles notification permission separately
  }

  const watcherId = await BackgroundGeolocation.addWatcher(
    {
      backgroundTitle: `${params.vehicleName} — Live Tracking Active`,
      backgroundMessage:
        'Sharing live GPS coordinates with the authorized vehicle owner. Tap to open.',
      requestPermissions: true,
      stale: false,
      distanceFilter: params.distanceFilterMeters ?? 15,
    },
    (position?: BgLocation, error?: { code?: string; message?: string }) => {
      if (error) {
        params.onError(
          error.code || 'UNAVAILABLE',
          error.message || 'Background location error'
        );
        return;
      }
      if (!position) return;
      const now = Date.now();
      const speedKmh =
        position.speed != null && !Number.isNaN(position.speed)
          ? Math.max(0, position.speed * 3.6)
          : null;
      const loc: VehicleLocation = {
        lat: position.latitude,
        lng: position.longitude,
        accuracy: position.accuracy,
        speed: speedKmh,
        bearing:
          position.bearing != null && !Number.isNaN(position.bearing)
            ? position.bearing
            : null,
        timestamp: position.time || now,
        source: position.accuracy > 100 ? 'NETWORK_APPROX' : 'GPS_LIVE',
      };
      params.onLocation(loc);
    }
  );

  return { watcherId };
}

export async function stopNativeBackgroundLocationWatch(
  handle: NativeBackgroundWatchHandle | null
): Promise<void> {
  if (!handle || !isNativeAndroid()) return;
  try {
    await BackgroundGeolocation.removeWatcher({ id: handle.watcherId });
  } catch {
    // Ignore cleanup errors if watcher was already removed
  }
}

export async function openNativeLocationSettings(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await BackgroundGeolocation.openSettings();
  } catch {
    // Ignore if unavailable
  }
}

export async function ensureOwnerAlertNotificationChannel(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await LocalNotifications.createChannel({
      id: OWNER_ALERT_CHANNEL_ID,
      name: 'Vehicle & Delivery Alerts',
      description: 'Proximity, arrival, SOS, low battery, and connection loss notifications',
      importance: 5,
      visibility: 1,
      vibration: true,
      sound: 'default',
    });
  } catch {
    // Ignore channel creation errors on older Android versions
  }
}

export async function requestNativeNotificationPermissions(): Promise<boolean> {
  if (!isNativePlatform()) return false;
  try {
    const res = await LocalNotifications.requestPermissions();
    return res.display === 'granted';
  } catch {
    return false;
  }
}

export async function sendNativeLocalAlert(params: {
  title: string;
  body: string;
  id?: number;
}): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return;
    await LocalNotifications.schedule({
      notifications: [
        {
          id: params.id ?? Math.floor(Date.now() % 2_000_000_000),
          title: params.title,
          body: params.body,
          channelId: isNativeAndroid() ? OWNER_ALERT_CHANNEL_ID : undefined,
          schedule: { at: new Date(Date.now() + 100) },
        },
      ],
    });
  } catch {
    // Ignore local notification scheduling failures
  }
}

export async function registerNativePushNotifications(handlers: {
  onToken?: (token: string) => void;
  onNotificationReceived?: (notification: PushNotificationSchema) => void;
  onError?: (err: string) => void;
}): Promise<() => void> {
  if (!isNativePlatform()) {
    return () => {};
  }
  const listeners: Array<{ remove: () => Promise<void> }> = [];
  try {
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') {
      handlers.onError?.('Push notification permission denied.');
      return () => {};
    }

    listeners.push(
      await PushNotifications.addListener('registration', (token: Token) => {
        handlers.onToken?.(token.value);
      })
    );
    listeners.push(
      await PushNotifications.addListener('registrationError', (err) => {
        handlers.onError?.(err.error || 'FCM registration failed.');
      })
    );
    listeners.push(
      await PushNotifications.addListener('pushNotificationReceived', (notif) => {
        handlers.onNotificationReceived?.(notif);
      })
    );

    await PushNotifications.register();
  } catch (err: unknown) {
    handlers.onError?.(err instanceof Error ? err.message : 'Push registration unavailable.');
  }

  return () => {
    listeners.forEach((l) => {
      void l.remove();
    });
  };
}

export async function getNativeNetworkStatus(): Promise<boolean> {
  if (!isNativePlatform()) {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  }
  try {
    const status = await Network.getStatus();
    return status.connected;
  } catch {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  }
}

export async function signInWithNativeGoogleCredentialManager(): Promise<{
  idToken: string;
}> {
  if (!isNativePlatform()) {
    throw new Error('Native Google Credential Manager sign-in is only available in Capacitor native builds.');
  }

  const result = await FirebaseAuthentication.signInWithGoogle({
    useCredentialManager: true,
  });

  const idToken = result.credential?.idToken;
  if (!idToken) {
    throw new Error(
      'Native Google Sign-In completed without an ID token. Verify google-services.json, Web OAuth client ID (default_web_client_id), and SHA-1/SHA-256 fingerprints in Firebase Console.'
    );
  }

  return { idToken };
}

export async function signOutNativeFirebase(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await FirebaseAuthentication.signOut();
  } catch {
    // Non-fatal if native session was already cleared
  }
}

/**
 * Explicit catalog of features that require native Android implementation
 * beyond wrapping the web bundle in a Capacitor WebView.
 */
export const NATIVE_ANDROID_REQUIREMENTS = {
  googleSignIn:
    '@capacitor-firebase/authentication (Android Credential Manager; requires android/app/google-services.json + SHA-1/SHA-256)',
  backgroundGps: '@capacitor-community/background-geolocation',
  foregroundService: '@capawesome-team/capacitor-android-foreground-service',
  locationPermissions: '@capacitor/geolocation',
  pushNotifications: '@capacitor/push-notifications (requires android/app/google-services.json + FCM backend)',
  localNotifications: '@capacitor/local-notifications',
  geofencing:
    'Requires native Android Google Play Services GeofencingClient plugin or server-side Cloud Functions + FCM push trigger; web evaluateGeofence only executes while Owner WebView is active.',
} as const;
