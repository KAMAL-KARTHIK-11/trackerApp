import { useCallback, useEffect, useRef, useState } from 'react';
import { Geolocation } from '@capacitor/geolocation';
import { isNativePlatform } from '../lib/nativeBridge';

export interface OwnerGpsLocation {
  lat: number;
  lng: number;
  accuracy: number;
  heading: number | null;
  speed: number | null;
  timestamp: number;
}

export type OwnerLocationPermissionState = 'prompt' | 'granted' | 'denied' | 'unknown';

interface UseOwnerCurrentLocationOptions {
  /** Automatically starts fetching & watching GPS when true, and stops cleanly when false/unmounted. */
  enabled: boolean;
}

export interface UseOwnerCurrentLocationResult {
  location: OwnerGpsLocation | null;
  loading: boolean;
  error: string | null;
  permission: OwnerLocationPermissionState;
  /** Manually requests a fresh GPS reading (e.g., when tapping My Location). Returns the new fix or null on failure. */
  refresh: () => Promise<OwnerGpsLocation | null>;
  clearError: () => void;
}

function formatGeolocationError(err: unknown): {
  message: string;
  permissionDenied: boolean;
} {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: unknown }).code
      : undefined;
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message || '')
        : '';
  const lower = rawMessage.toLowerCase();

  if (
    code === 1 ||
    lower.includes('permission denied') ||
    lower.includes('not granted') ||
    lower.includes('denied')
  ) {
    return {
      permissionDenied: true,
      message:
        'Location permission denied. Enable location access for this app in device or browser settings to show your live ME marker.',
    };
  }

  if (
    lower.includes('location services') ||
    lower.includes('gps') && lower.includes('disabled') ||
    lower.includes('services are not enabled') ||
    lower.includes('os-plug-gloc-0007') ||
    lower.includes('os-plug-gloc-0008')
  ) {
    return {
      permissionDenied: false,
      message:
        'GPS / Location services are disabled on this device. Turn on Location in Android settings and tap My Location.',
    };
  }

  if (code === 3 || lower.includes('timeout') || lower.includes('timed out')) {
    return {
      permissionDenied: false,
      message:
        'GPS signal timed out. Move toward an open sky view or tap My Location to try again.',
    };
  }

  if (code === 2 || lower.includes('unavailable')) {
    return {
      permissionDenied: false,
      message:
        'Your current location is temporarily unavailable. Confirm GPS is enabled and try again.',
    };
  }

  return {
    permissionDenied: false,
    message: rawMessage || 'Unable to get your current GPS location right now.',
  };
}

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Private, owner-local device GPS hook using @capacitor/geolocation on Android/iOS
 * and navigator.geolocation on web. Never uploads owner GPS to Firestore and never
 * substitutes saved destination or driver coordinates.
 */
export function useOwnerCurrentLocation({
  enabled,
}: UseOwnerCurrentLocationOptions): UseOwnerCurrentLocationResult {
  const [location, setLocation] = useState<OwnerGpsLocation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permission, setPermission] = useState<OwnerLocationPermissionState>('unknown');

  const nativeWatchIdRef = useRef<string | null>(null);
  const webWatchIdRef = useRef<number | null>(null);
  const startingWatchRef = useRef(false);
  const mountedRef = useRef(true);

  const stopWatching = useCallback(async () => {
    startingWatchRef.current = false;

    const nativeId = nativeWatchIdRef.current;
    nativeWatchIdRef.current = null;
    if (nativeId !== null) {
      try {
        await Geolocation.clearWatch({ id: nativeId });
      } catch {
        // Ignore cleanup failures if watcher was already cleared by OS
      }
    }

    const webId = webWatchIdRef.current;
    webWatchIdRef.current = null;
    if (webId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        navigator.geolocation.clearWatch(webId);
      } catch {
        // Ignore cleanup failures
      }
    }
  }, []);

  const ensurePermission = useCallback(async (): Promise<boolean> => {
    if (!isNativePlatform()) {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        if (mountedRef.current) {
          setPermission('denied');
          setError('Geolocation is not supported on this browser or device.');
        }
        return false;
      }
      return true;
    }

    try {
      let status = await Geolocation.checkPermissions();
      if (status.location !== 'granted' && status.coarseLocation !== 'granted') {
        status = await Geolocation.requestPermissions({
          permissions: ['location', 'coarseLocation'],
        });
      }
      const granted = status.location === 'granted' || status.coarseLocation === 'granted';
      if (mountedRef.current) {
        setPermission(granted ? 'granted' : 'denied');
        if (!granted) {
          setError(
            'Location permission denied. Allow location access in Android App Settings to display your live ME position.'
          );
        }
      }
      return granted;
    } catch (err) {
      const formatted = formatGeolocationError(err);
      if (mountedRef.current) {
        if (formatted.permissionDenied) setPermission('denied');
        setError(formatted.message);
      }
      return false;
    }
  }, []);

  const applyCoords = useCallback(
    (
      coords: {
        latitude: number;
        longitude: number;
        accuracy?: number | null;
        heading?: number | null;
        speed?: number | null;
      },
      timestamp?: number
    ): OwnerGpsLocation | null => {
      if (!isValidLatLng(coords.latitude, coords.longitude)) return null;
      const fix: OwnerGpsLocation = {
        lat: coords.latitude,
        lng: coords.longitude,
        accuracy:
          coords.accuracy != null && Number.isFinite(coords.accuracy) && coords.accuracy > 0
            ? coords.accuracy
            : 25,
        heading:
          coords.heading != null && Number.isFinite(coords.heading) ? coords.heading : null,
        speed: coords.speed != null && Number.isFinite(coords.speed) ? coords.speed : null,
        timestamp: timestamp || Date.now(),
      };
      if (mountedRef.current) {
        setLocation(fix);
        setPermission('granted');
        setError(null);
      }
      return fix;
    },
    []
  );

  const fetchSingleFix = useCallback(async (): Promise<OwnerGpsLocation | null> => {
    const allowed = await ensurePermission();
    if (!allowed) return null;

    if (isNativePlatform()) {
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 5000,
        enableLocationFallback: true,
      });
      return applyCoords(pos.coords, pos.timestamp);
    }

    return new Promise<OwnerGpsLocation | null>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(applyCoords(pos.coords, pos.timestamp)),
        (err) => reject(err),
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 5000,
        }
      );
    });
  }, [applyCoords, ensurePermission]);

  const startWatching = useCallback(async () => {
    // Prevent duplicate watchers across StrictMode mounts or rapid tab switches
    if (
      startingWatchRef.current ||
      nativeWatchIdRef.current !== null ||
      webWatchIdRef.current !== null
    ) {
      return;
    }

    startingWatchRef.current = true;
    if (mountedRef.current) {
      setLoading(true);
      setError(null);
    }

    const allowed = await ensurePermission();
    if (!allowed || !mountedRef.current || !startingWatchRef.current) {
      startingWatchRef.current = false;
      if (mountedRef.current) setLoading(false);
      return;
    }

    try {
      // Grab an initial fix promptly so the map centers quickly
      await fetchSingleFix();
    } catch (err) {
      if (mountedRef.current) {
        const formatted = formatGeolocationError(err);
        if (formatted.permissionDenied) setPermission('denied');
        setError(formatted.message);
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }

    // Abort watcher creation if the map unmounted while waiting for the first fix
    if (!mountedRef.current || !startingWatchRef.current) {
      startingWatchRef.current = false;
      return;
    }

    if (isNativePlatform()) {
      try {
        const id = await Geolocation.watchPosition(
          {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 3000,
            interval: 5000,
            minimumUpdateInterval: 3000,
            enableLocationFallback: true,
          },
          (pos, err) => {
            if (!mountedRef.current) return;
            if (err) {
              const formatted = formatGeolocationError(err);
              if (formatted.permissionDenied) setPermission('denied');
              setError(formatted.message);
              return;
            }
            if (pos) {
              applyCoords(pos.coords, pos.timestamp);
            }
          }
        );
        if (!mountedRef.current || !startingWatchRef.current) {
          await Geolocation.clearWatch({ id }).catch(() => {});
          return;
        }
        nativeWatchIdRef.current = id;
      } catch (err) {
        if (mountedRef.current) {
          const formatted = formatGeolocationError(err);
          setError(formatted.message);
        }
      } finally {
        startingWatchRef.current = false;
      }
      return;
    }

    try {
      const id = navigator.geolocation.watchPosition(
        (pos) => {
          if (!mountedRef.current) return;
          applyCoords(pos.coords, pos.timestamp);
        },
        (err) => {
          if (!mountedRef.current) return;
          const formatted = formatGeolocationError(err);
          if (formatted.permissionDenied) setPermission('denied');
          setError(formatted.message);
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 3000,
        }
      );
      webWatchIdRef.current = id;
    } catch (err) {
      if (mountedRef.current) {
        const formatted = formatGeolocationError(err);
        setError(formatted.message);
      }
    } finally {
      startingWatchRef.current = false;
    }
  }, [applyCoords, ensurePermission, fetchSingleFix]);

  const refresh = useCallback(async (): Promise<OwnerGpsLocation | null> => {
    if (mountedRef.current) {
      setLoading(true);
      setError(null);
    }
    try {
      const fix = await fetchSingleFix();
      // Restart live watch if permission was just granted or watcher stopped earlier
      if (
        enabled &&
        fix &&
        nativeWatchIdRef.current === null &&
        webWatchIdRef.current === null &&
        !startingWatchRef.current
      ) {
        void startWatching();
      }
      return fix;
    } catch (err) {
      if (mountedRef.current) {
        const formatted = formatGeolocationError(err);
        if (formatted.permissionDenied) setPermission('denied');
        setError(formatted.message);
      }
      return null;
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [enabled, fetchSingleFix, startWatching]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (enabled) {
      void startWatching();
    } else {
      void stopWatching();
    }
    return () => {
      void stopWatching();
    };
  }, [enabled, startWatching, stopWatching]);

  return {
    location,
    loading,
    error,
    permission,
    refresh,
    clearError: useCallback(() => setError(null), []),
  };
}
