import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Compass,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  Move,
  Navigation,
  Radio,
  Route as RouteIcon,
  WifiOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  computeVehicleStatus,
  formatDistance,
  formatDuration,
  formatLocationSource,
  formatRelativeTime,
  getStatusDisplay,
  haversineDistanceKm,
} from '../lib/geo';
import type { Destination, Vehicle } from '../types/tracker';

const GOOGLE_MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const DEFAULT_CENTER = { lat: 17.385, lng: 78.4867 }; // Hyderabad default viewport only when no vehicle coordinates exist

export interface RouteSummary {
  distanceMeters: number;
  durationMillis: number;
}

const FLEET_ROUTE_COLORS = [
  '#059669', // emerald
  '#2563EB', // blue
  '#7C3AED', // violet
  '#D97706', // amber
  '#DB2777', // pink
  '#0891B2', // cyan
];

interface RouteOverlayProps {
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
  visible: boolean;
  isPrimary?: boolean;
  strokeColor?: string;
  onSummary?: (summary: RouteSummary | null, error: string | null) => void;
}

type ComputeRoutesPromise = ReturnType<typeof google.maps.routes.Route.computeRoutes>;

/**
 * Modern Routes API renderer using useMapsLibrary('routes') and Route.computeRoutes().
 * Strictly avoids legacy DirectionsService and prevents infinite useEffect request loops.
 */
const RouteOverlay: React.FC<RouteOverlayProps> = ({
  origin,
  destination,
  visible,
  isPrimary = true,
  strokeColor = '#0F2557',
  onSummary,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: ComputeRoutesPromise } | null>(null);
  const onSummaryRef = useRef(onSummary);

  useEffect(() => {
    onSummaryRef.current = onSummary;
  });

  // Round to ~11m precision to avoid unnecessary re-routing on micro GPS jitter
  const originKey = origin ? `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}` : '';
  const destKey = destination ? `${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}` : '';
  const originLat = origin?.lat ?? null;
  const originLng = origin?.lng ?? null;
  const destLat = destination?.lat ?? null;
  const destLng = destination?.lng ?? null;

  useEffect(() => {
    if (!visible || !originKey || !destKey || originLat == null || originLng == null || destLat == null || destLng == null) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      if (!originKey || !destKey) {
        lastFetchedKeyRef.current = null;
        inFlightRef.current = null;
        onSummaryRef.current?.(null, null);
      }
      return;
    }

    if (!routesLib || !map) {
      return;
    }

    const requestKey = `${originKey}->${destKey}:DRIVING`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        p.setOptions({
          strokeColor: isPrimary ? '#0F2557' : strokeColor,
          strokeOpacity: isPrimary ? 0.94 : 0.68,
          strokeWeight: isPrimary ? 5 : 3.5,
          zIndex: isPrimary ? 30 : 12,
        });
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: ComputeRoutesPromise;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: { lat: originLat, lng: originLng },
        destination: { lat: destLat, lng: destLng },
        travelMode: 'DRIVING',
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      };
      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        if (!routes || routes.length === 0) {
          onSummaryRef.current?.(null, 'No road route available for these coordinates.');
          return;
        }

        const primaryRoute = routes[0];
        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: isPrimary ? '#0F2557' : strokeColor,
            strokeOpacity: isPrimary ? 0.94 : 0.68,
            strokeWeight: isPrimary ? 5 : 3.5,
            zIndex: isPrimary ? 30 : 12,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        onSummaryRef.current?.(
          {
            distanceMeters: primaryRoute.distanceMeters ?? 0,
            durationMillis: primaryRoute.durationMillis ?? 0,
          },
          null
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('429') ||
          msg.includes('OVER_QUERY_LIMIT')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onSummaryRef.current?.(null, 'Road route unavailable');
      });

    return () => {
      cancelled = true;
    };
  }, [
    routesLib,
    map,
    visible,
    isPrimary,
    strokeColor,
    originKey,
    destKey,
    originLat,
    originLng,
    destLat,
    destLng,
  ]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
};

/**
 * Geofence radius circle rendered imperatively in useRef so no state loops occur.
 */
const GeofenceCircleOverlay: React.FC<{
  destination: Destination | null;
}> = ({ destination }) => {
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);

  const destLat = destination?.lat ?? null;
  const destLng = destination?.lng ?? null;
  const radiusM = destination ? destination.alertRadiusKm * 1000 : 0;

  useEffect(() => {
    if (!map || destLat == null || destLng == null || radiusM <= 0) {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
      return;
    }

    if (!circleRef.current) {
      circleRef.current = new google.maps.Circle({
        map,
        center: { lat: destLat, lng: destLng },
        radius: radiusM,
        fillColor: '#2563EB',
        fillOpacity: 0.08,
        strokeColor: '#0F2557',
        strokeOpacity: 0.45,
        strokeWeight: 1.5,
        clickable: false,
      });
    } else {
      circleRef.current.setCenter({ lat: destLat, lng: destLng });
      circleRef.current.setRadius(radiusM);
      circleRef.current.setMap(map);
    }
  }, [map, destLat, destLng, radiusM]);

  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, []);

  return null;
};

/**
 * Imperative Places API (New) Autocomplete input mounted cleanly via useRef (CF8 compliant).
 */
export const PlacesSearchBox: React.FC<{
  onPlaceSelected: (place: { name: string; address: string; lat: number; lng: number }) => void;
}> = ({ onPlaceSelected }) => {
  const placesLib = useMapsLibrary('places');
  const containerRef = useRef<HTMLDivElement>(null);
  const callbackRef = useRef(onPlaceSelected);

  useEffect(() => {
    callbackRef.current = onPlaceSelected;
  });

  useEffect(() => {
    if (!placesLib || !containerRef.current) return;
    const container = containerRef.current;
    container.innerHTML = '';

    const autocomplete = new placesLib.PlaceAutocompleteElement();
    autocomplete.style.width = '100%';
    container.appendChild(autocomplete);

    const handleSelect = (e: Event) => {
      const event = e as google.maps.places.PlacePredictionSelectEvent;
      const place = event.placePrediction.toPlace();
      void place
        .fetchFields({
          fields: ['location', 'displayName', 'formattedAddress'],
        })
        .then(() => {
          if (place.location) {
            callbackRef.current({
              name: place.displayName || 'Selected Place',
              address: place.formattedAddress || '',
              lat: place.location.lat(),
              lng: place.location.lng(),
            });
          }
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
        });
    };

    autocomplete.addEventListener('gmp-select', handleSelect);
    return () => {
      autocomplete.removeEventListener('gmp-select', handleSelect);
      container.innerHTML = '';
    };
  }, [placesLib]);

  return (
    <div
      ref={containerRef}
      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white overflow-hidden"
    />
  );
};

interface MapCameraControllerProps {
  vehicles: Vehicle[];
  selectedVehicle: Vehicle | null;
  activeDestination: Destination | null;
  ownerPosition: { lat: number; lng: number } | null;
  followSelected: boolean;
  focusSelectionSignal: number;
  fitAllSignal: number;
  recenterSignal: number;
  focusOwnerSignal: number;
  zoomDeltaSignal: { seq: number; delta: number };
}

const MapCameraController: React.FC<MapCameraControllerProps> = ({
  vehicles,
  selectedVehicle,
  activeDestination,
  ownerPosition,
  followSelected,
  focusSelectionSignal,
  fitAllSignal,
  recenterSignal,
  focusOwnerSignal,
  zoomDeltaSignal,
}) => {
  const map = useMap();
  const selLat = selectedVehicle?.currentLocation?.lat ?? null;
  const selLng = selectedVehicle?.currentLocation?.lng ?? null;
  const ownerLat = ownerPosition?.lat ?? null;
  const ownerLng = ownerPosition?.lng ?? null;

  useEffect(() => {
    if (!map || !followSelected || selLat == null || selLng == null) return;
    map.panTo({ lat: selLat, lng: selLng });
  }, [map, followSelected, selLat, selLng]);

  // Always jump smoothly to vehicle when user explicitly clicks Vehicle 1, Vehicle 2, etc.
  useEffect(() => {
    if (!map || focusSelectionSignal === 0) return;
    if (selLat != null && selLng != null) {
      map.panTo({ lat: selLat, lng: selLng });
      const currentZoom = map.getZoom() ?? 13;
      if (currentZoom < 14) {
        map.setZoom(15);
      }
    }
  }, [map, focusSelectionSignal, selLat, selLng]);

  useEffect(() => {
    if (!map || focusOwnerSignal === 0 || ownerLat == null || ownerLng == null) return;
    map.panTo({ lat: ownerLat, lng: ownerLng });
    map.setZoom(15);
  }, [map, focusOwnerSignal, ownerLat, ownerLng]);

  useEffect(() => {
    if (!map || recenterSignal === 0) return;
    if (selLat != null && selLng != null) {
      map.panTo({ lat: selLat, lng: selLng });
      map.setZoom(15);
    } else if (activeDestination) {
      map.panTo({ lat: activeDestination.lat, lng: activeDestination.lng });
      map.setZoom(14);
    } else if (ownerLat != null && ownerLng != null) {
      map.panTo({ lat: ownerLat, lng: ownerLng });
      map.setZoom(14);
    }
  }, [map, recenterSignal, selLat, selLng, activeDestination, ownerLat, ownerLng]);

  useEffect(() => {
    if (!map || fitAllSignal === 0) return;
    const bounds = new google.maps.LatLngBounds();
    let pointsCount = 0;
    vehicles.forEach((v) => {
      if (v.currentLocation) {
        bounds.extend({ lat: v.currentLocation.lat, lng: v.currentLocation.lng });
        pointsCount++;
      }
    });
    if (activeDestination) {
      bounds.extend({ lat: activeDestination.lat, lng: activeDestination.lng });
      pointsCount++;
    }
    if (ownerLat != null && ownerLng != null) {
      bounds.extend({ lat: ownerLat, lng: ownerLng });
      pointsCount++;
    }
    if (pointsCount === 1) {
      const center = bounds.getCenter();
      map.panTo({ lat: center.lat(), lng: center.lng() });
      map.setZoom(14);
    } else if (pointsCount > 1) {
      map.fitBounds(bounds, 64);
    }
  }, [map, fitAllSignal, vehicles, activeDestination, ownerLat, ownerLng]);

  useEffect(() => {
    if (!map || zoomDeltaSignal.seq === 0) return;
    const current = map.getZoom() ?? 13;
    map.setZoom(Math.max(3, Math.min(20, current + zoomDeltaSignal.delta)));
  }, [map, zoomDeltaSignal]);

  return null;
};

interface LiveTrackingMapProps {
  vehicles: Vehicle[];
  selectedVehicleId: string | null;
  onSelectVehicle: (vehicleId: string) => void;
  activeDestination: Destination | null;
  activeDestinationsByVehicle?: Record<string, Destination | null>;
  ownerPosition?: { lat: number; lng: number } | null;
  onRelocateOwnerPosition?: (coords: { lat: number; lng: number }) => void;
  isOnline: boolean;
  pickDestinationMode?: boolean;
  onMapPickCoordinate?: (coords: { lat: number; lng: number }) => void;
  onConnectAndTrack?: (vehicle: Vehicle) => void;
  onOpenDestinations?: () => void;
  heightClassName?: string;
}

export const LiveTrackingMap: React.FC<LiveTrackingMapProps> = ({
  vehicles,
  selectedVehicleId,
  onSelectVehicle,
  activeDestination,
  activeDestinationsByVehicle,
  ownerPosition = null,
  onRelocateOwnerPosition,
  isOnline,
  pickDestinationMode = false,
  onMapPickCoordinate,
  onConnectAndTrack,
  onOpenDestinations,
  heightClassName = 'h-[480px] lg:h-[600px]',
}) => {
  const [followSelected, setFollowSelected] = useState(true);
  const [showRoute, setShowRoute] = useState(true);
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [relocatePinMode, setRelocatePinMode] = useState(false);
  const [locatingOwner, setLocatingOwner] = useState(false);
  const [focusSelectionSignal, setFocusSelectionSignal] = useState(0);
  const [focusOwnerSignal, setFocusOwnerSignal] = useState(0);
  const [fitAllSignal, setFitAllSignal] = useState(0);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [zoomDeltaSignal, setZoomDeltaSignal] = useState({ seq: 0, delta: 0 });
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0] ?? null,
    [vehicles, selectedVehicleId]
  );

  // Target point for selected vehicle: its active destination OR owner's local relocated position
  const selectedRouteTarget = useMemo(() => {
    if (activeDestination) {
      return { lat: activeDestination.lat, lng: activeDestination.lng, label: activeDestination.name };
    }
    if (ownerPosition) {
      return { lat: ownerPosition.lat, lng: ownerPosition.lng, label: 'My Position (Owner)' };
    }
    return null;
  }, [activeDestination, ownerPosition]);

  // All connected vehicles (up to 6) with road routes to their destination or owner's local position
  const multiVehicleRoutes = useMemo(() => {
    return vehicles
      .filter((v) => Boolean(v.currentLocation) && v.pairingStatus === 'PAIRED')
      .slice(0, 6)
      .map((v, idx) => {
        const vehDest = activeDestinationsByVehicle?.[v.id] ?? (v.id === selectedVehicle?.id ? activeDestination : null);
        const target = vehDest
          ? { lat: vehDest.lat, lng: vehDest.lng }
          : ownerPosition
            ? { lat: ownerPosition.lat, lng: ownerPosition.lng }
            : null;
        return {
          vehicle: v,
          target,
          isPrimary: v.id === selectedVehicle?.id,
          color: FLEET_ROUTE_COLORS[idx % FLEET_ROUTE_COLORS.length],
        };
      })
      .filter((entry): entry is typeof entry & { target: { lat: number; lng: number } } => Boolean(entry.target));
  }, [vehicles, activeDestinationsByVehicle, activeDestination, ownerPosition, selectedVehicle]);

  const handleSelectAndFocusVehicle = (vehicleId: string) => {
    onSelectVehicle(vehicleId);
    setFocusSelectionSignal((s) => s + 1);
  };

  const handleUseMyGpsPosition = () => {
    if (!navigator.geolocation || !onRelocateOwnerPosition) return;
    setLocatingOwner(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onRelocateOwnerPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setLocatingOwner(false);
        setRelocatePinMode(false);
        setFocusOwnerSignal((s) => s + 1);
      },
      () => {
        setLocatingOwner(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const initialCenter = useMemo(() => {
    if (selectedVehicle?.currentLocation) {
      return {
        lat: selectedVehicle.currentLocation.lat,
        lng: selectedVehicle.currentLocation.lng,
      };
    }
    const firstWithLoc = vehicles.find((v) => v.currentLocation);
    if (firstWithLoc?.currentLocation) {
      return {
        lat: firstWithLoc.currentLocation.lat,
        lng: firstWithLoc.currentLocation.lng,
      };
    }
    if (activeDestination) {
      return { lat: activeDestination.lat, lng: activeDestination.lng };
    }
    if (ownerPosition) {
      return ownerPosition;
    }
    return DEFAULT_CENTER;
  }, [selectedVehicle, vehicles, activeDestination, ownerPosition]);

  const directDistanceKm = useMemo(() => {
    if (!selectedVehicle?.currentLocation || !selectedRouteTarget) return null;
    return haversineDistanceKm(
      selectedVehicle.currentLocation.lat,
      selectedVehicle.currentLocation.lng,
      selectedRouteTarget.lat,
      selectedRouteTarget.lng
    );
  }, [selectedVehicle, selectedRouteTarget]);

  const selectedStatus = selectedVehicle ? computeVehicleStatus(selectedVehicle) : null;
  const selectedStatusInfo = selectedStatus ? getStatusDisplay(selectedStatus) : null;

  const markerBgByTone = (tone: 'green' | 'amber' | 'red' | 'slate') => {
    switch (tone) {
      case 'green':
        return 'bg-emerald-600 border-white text-white';
      case 'amber':
        return 'bg-amber-600 border-white text-white';
      case 'red':
        return 'bg-red-600 border-white text-white';
      default:
        return 'bg-slate-600 border-white text-white';
    }
  };

  if (!isOnline || !GOOGLE_MAPS_API_KEY) {
    return (
      <div
        className={`relative w-full ${heightClassName} rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 flex flex-col justify-between p-6 overflow-hidden`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 flex items-center justify-center">
              <WifiOff className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {!isOnline ? 'Offline Coordinate View' : 'Map Tile Key Unavailable'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {!isOnline
                  ? 'Displaying cached last-known vehicle coordinates. Live road routing and ETA are unavailable offline.'
                  : 'Google Maps API key is not configured in environment variables.'}
              </p>
            </div>
          </div>
        </div>

        <div className="my-auto grid grid-cols-1 md:grid-cols-2 gap-4">
          {vehicles.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No vehicles with cached coordinates yet.
            </p>
          ) : (
            vehicles.map((v) => {
              const st = getStatusDisplay(computeVehicleStatus(v));
              return (
                <button
                  type="button"
                  key={v.id}
                  onClick={() => onSelectVehicle(v.id)}
                  className={`text-left rounded-xl border p-4 transition-colors ${
                    v.id === selectedVehicle?.id
                      ? 'border-[#0F2557] bg-white dark:bg-slate-950'
                      : 'border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                      {v.displayName}
                    </span>
                    <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                      {st.label} (Cached)
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    {v.currentLocation
                      ? `${v.currentLocation.lat.toFixed(5)}, ${v.currentLocation.lng.toFixed(5)}`
                      : 'Coordinates unavailable'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {formatLocationSource(v.currentLocation?.source)} ·{' '}
                    {formatRelativeTime(v.currentLocation?.timestamp)}
                  </p>
                </button>
              );
            })
          )}
        </div>

        <div className="text-xs text-slate-500 dark:text-slate-400">
          Offline Haversine distance to active destination:{' '}
          <strong className="font-mono text-slate-900 dark:text-white tabular-nums">
            {formatDistance(directDistanceKm)}
          </strong>{' '}
          · ETA unavailable offline
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-100 dark:bg-slate-900">
      {/* Quick Vehicle Switcher Bar (Vehicle 1, Vehicle 2, ...) + Relocate My Position */}
      {vehicles.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 py-2.5 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
            {vehicles.map((v, index) => {
              const st = getStatusDisplay(computeVehicleStatus(v));
              const isSel = v.id === selectedVehicle?.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => handleSelectAndFocusVehicle(v.id)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 ${
                    isSel
                      ? 'bg-[#0F2557] text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      st.tone === 'green'
                        ? 'bg-emerald-400'
                        : st.tone === 'amber'
                          ? 'bg-amber-400'
                          : st.tone === 'red'
                            ? 'bg-red-400'
                            : 'bg-slate-400'
                    }`}
                  />
                  <span>{v.displayName || `Vehicle ${index + 1}`}</span>
                </button>
              );
            })}
          </div>

          {onRelocateOwnerPosition && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleUseMyGpsPosition}
                disabled={locatingOwner}
                title="Locate my current position on map (private to Owner)"
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <LocateFixed className="w-3.5 h-3.5 text-[#0F2557] dark:text-blue-400" />
                {locatingOwner ? 'Locating...' : 'My Position'}
              </button>
              <button
                type="button"
                onClick={() => setRelocatePinMode((m) => !m)}
                title="Tap anywhere on map to relocate your private Owner pin"
                className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  relocatePinMode
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Move className="w-3.5 h-3.5" />
                {relocatePinMode ? 'Tap Map Now' : 'Relocate Me'}
              </button>
            </div>
          )}
        </div>
      )}

      <div className={`relative w-full ${heightClassName}`}>
        <APIProvider apiKey={GOOGLE_MAPS_API_KEY} language="en" region="IN">
          <GoogleMap
            defaultCenter={initialCenter}
            defaultZoom={13}
            mapId="DEMO_MAP_ID"
            mapTypeId={mapTypeId}
            gestureHandling="greedy"
            disableDefaultUI
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            onClick={(ev) => {
              if (!ev.detail.latLng) return;
              const clicked = {
                lat: ev.detail.latLng.lat,
                lng: ev.detail.latLng.lng,
              };
              if (pickDestinationMode && onMapPickCoordinate) {
                onMapPickCoordinate(clicked);
              } else if (relocatePinMode && onRelocateOwnerPosition) {
                onRelocateOwnerPosition(clicked);
                setRelocatePinMode(false);
              }
            }}
            style={{ width: '100%', height: '100%' }}
          >
            <MapCameraController
              vehicles={vehicles}
              selectedVehicle={selectedVehicle}
              activeDestination={activeDestination}
              ownerPosition={ownerPosition}
              followSelected={followSelected}
              focusSelectionSignal={focusSelectionSignal}
              focusOwnerSignal={focusOwnerSignal}
              fitAllSignal={fitAllSignal}
              recenterSignal={recenterSignal}
              zoomDeltaSignal={zoomDeltaSignal}
            />

            {/* Multi-vehicle Rapido-style road route paths for ALL connected vehicles */}
            {multiVehicleRoutes.map(({ vehicle, target, isPrimary, color }) =>
              vehicle.currentLocation ? (
                <RouteOverlay
                  key={`route-${vehicle.id}`}
                  origin={{
                    lat: vehicle.currentLocation.lat,
                    lng: vehicle.currentLocation.lng,
                  }}
                  destination={target}
                  visible={showRoute}
                  isPrimary={isPrimary}
                  strokeColor={color}
                  onSummary={
                    isPrimary
                      ? (summary, err) => {
                          setRouteSummary(summary);
                          setRouteError(err);
                        }
                      : undefined
                  }
                />
              ) : null
            )}

            <GeofenceCircleOverlay destination={activeDestination} />

            {/* Vehicle Markers */}
            {vehicles.map((v) => {
              if (!v.currentLocation) return null;
              const st = computeVehicleStatus(v);
              const info = getStatusDisplay(st);
              const isSelected = v.id === selectedVehicle?.id;
              return (
                <AdvancedMarker
                  key={v.id}
                  position={{ lat: v.currentLocation.lat, lng: v.currentLocation.lng }}
                  title={`${v.displayName} — ${info.label}`}
                  zIndex={isSelected ? 50 : 20}
                  onClick={() => handleSelectAndFocusVehicle(v.id)}
                >
                  <div className="flex flex-col items-center cursor-pointer select-none">
                    <div
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shadow-md border whitespace-nowrap mb-1 ${
                        isSelected
                          ? 'bg-[#0F2557] text-white border-white'
                          : 'bg-white text-slate-900 border-slate-200'
                      }`}
                    >
                      {v.displayName}
                    </div>
                    <div
                      className={`w-9 h-9 rounded-full border-2 shadow-lg flex items-center justify-center transition-transform ${
                        isSelected ? 'scale-110' : 'scale-95'
                      } ${markerBgByTone(info.tone)}`}
                      style={{
                        transform:
                          v.currentLocation.bearing != null
                            ? `rotate(${Math.round(v.currentLocation.bearing)}deg)`
                            : undefined,
                      }}
                    >
                      <Navigation className="w-4 h-4 fill-current" />
                    </div>
                  </div>
                </AdvancedMarker>
              );
            })}

            {/* Owner's Local Relocatable Position Marker (Strictly Private to Owner) */}
            {ownerPosition && (
              <AdvancedMarker
                position={ownerPosition}
                title="My Position (Owner Only — Never shared with drivers)"
                zIndex={45}
              >
                <div className="flex flex-col items-center select-none">
                  <div className="px-2 py-0.5 rounded-lg bg-blue-600 text-white text-[10px] font-bold shadow-md border border-white whitespace-nowrap mb-1">
                    My Position
                  </div>
                  <div className="w-6 h-6 rounded-full bg-blue-600 border-2 border-white shadow-lg flex items-center justify-center">
                    <span className="w-2 h-2 rounded-full bg-white" />
                  </div>
                </div>
              </AdvancedMarker>
            )}

            {/* Active Destination Marker */}
            {activeDestination && (
              <AdvancedMarker
                position={{ lat: activeDestination.lat, lng: activeDestination.lng }}
                title={`Destination: ${activeDestination.name}`}
                zIndex={40}
              >
                <div className="flex flex-col items-center select-none">
                  <div className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-semibold shadow-md border border-white whitespace-nowrap mb-1">
                    {activeDestination.name} ({activeDestination.alertRadiusKm} km)
                  </div>
                  <div className="w-8 h-8 rounded-full bg-[#0F2557] border-2 border-white text-white shadow-lg flex items-center justify-center">
                    <MapPin className="w-4 h-4" />
                  </div>
                </div>
              </AdvancedMarker>
            )}
          </GoogleMap>
        </APIProvider>

        {/* Pick / Relocate on Map Banner */}
        {(pickDestinationMode || relocatePinMode) && (
          <div className="absolute top-3 left-3 right-16 z-20 rounded-xl bg-[#0F2557] text-white px-4 py-2.5 text-xs font-medium shadow-lg">
            {pickDestinationMode
              ? 'Tap anywhere on the map to set the destination coordinates.'
              : 'Tap anywhere on the map to relocate your Owner position pin (private to you — never shared with drivers).'}
          </div>
        )}

        {/* Right Floating Rapido-Style Controls */}
        <div className="absolute top-3 right-3 z-20 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => setZoomDeltaSignal((s) => ({ seq: s.seq + 1, delta: 1 }))}
            title="Zoom in"
            aria-label="Zoom in"
            className="w-10 h-10 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-sm flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoomDeltaSignal((s) => ({ seq: s.seq + 1, delta: -1 }))}
            title="Zoom out"
            aria-label="Zoom out"
            className="w-10 h-10 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-sm flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setRecenterSignal((s) => s + 1)}
            title="Recenter on selected vehicle"
            aria-label="Recenter on selected vehicle"
            className="w-10 h-10 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-sm flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Crosshair className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setFitAllSignal((s) => s + 1)}
            title="Show all vehicles"
            aria-label="Show all vehicles"
            className="w-10 h-10 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-sm flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setFollowSelected((f) => !f)}
            title={followSelected ? 'Following selected vehicle' : 'Follow selected vehicle'}
            aria-label="Toggle follow vehicle"
            className={`w-10 h-10 rounded-xl border shadow-sm flex items-center justify-center transition-colors ${
              followSelected
                ? 'bg-[#0F2557] border-[#0F2557] text-white'
                : 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Compass className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setMapTypeId((m) => (m === 'roadmap' ? 'hybrid' : 'roadmap'))}
            title={mapTypeId === 'roadmap' ? 'Switch to Satellite view' : 'Switch to Map view'}
            aria-label="Toggle map or satellite view"
            className={`w-10 h-10 rounded-xl border shadow-sm flex items-center justify-center transition-colors ${
              mapTypeId === 'hybrid'
                ? 'bg-[#0F2557] border-[#0F2557] text-white'
                : 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Layers className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowRoute((r) => !r)}
            title={showRoute ? 'Hide route line' : 'Show route line'}
            aria-label="Toggle route line"
            className={`w-10 h-10 rounded-xl border shadow-sm flex items-center justify-center transition-colors ${
              showRoute
                ? 'bg-[#0F2557] border-[#0F2557] text-white'
                : 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            {showRoute ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Rapido-Style Bottom Vehicle Telemetry Drawer */}
      {selectedVehicle && selectedStatusInfo && (
        <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                  {selectedVehicle.displayName}
                </h3>
                <span
                  className={`text-xs font-semibold ${
                    selectedStatusInfo.tone === 'green'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : selectedStatusInfo.tone === 'amber'
                        ? 'text-amber-700 dark:text-amber-400'
                        : selectedStatusInfo.tone === 'red'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {selectedStatusInfo.label}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {selectedVehicle.driverName || 'No driver paired'} ·{' '}
                {formatLocationSource(selectedVehicle.currentLocation?.source)} · Updated{' '}
                {formatRelativeTime(selectedVehicle.currentLocation?.timestamp)}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {onOpenDestinations && (
                <button
                  type="button"
                  onClick={onOpenDestinations}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {activeDestination ? 'Change Destination' : 'Set Destination'}
                </button>
              )}
              {onConnectAndTrack && selectedVehicle.pairingStatus === 'PAIRED' && (
                <button
                  type="button"
                  onClick={() => onConnectAndTrack(selectedVehicle)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#0F2557] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#18387d] transition-colors whitespace-nowrap"
                >
                  <Radio className="w-3.5 h-3.5" />
                  Connect &amp; Track
                </button>
              )}
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-5 gap-4">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Route Target
              </div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white truncate">
                {selectedRouteTarget ? selectedRouteTarget.label : 'Not set'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Distance Remaining
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {routeSummary
                  ? formatDistance(routeSummary.distanceMeters / 1000)
                  : formatDistance(directDistanceKm)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {routeSummary ? 'Road route' : directDistanceKm != null ? 'Direct Haversine' : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <RouteIcon className="w-3 h-3" />
                Estimated Arrival
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {routeSummary ? formatDuration(routeSummary.durationMillis / 1000) : 'ETA unavailable'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {routeSummary ? 'Estimate via Routes API' : routeError || 'Needs live fix & destination'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Speed &amp; Accuracy
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {selectedVehicle.currentLocation?.speed != null
                  ? `${Math.round(selectedVehicle.currentLocation.speed)} km/h`
                  : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {selectedVehicle.currentLocation
                  ? `±${Math.round(selectedVehicle.currentLocation.accuracy)} m`
                  : 'No fix'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Driver Battery
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {selectedVehicle.health?.batteryLevel != null
                  ? `${Math.round(selectedVehicle.health.batteryLevel)}%`
                  : 'Unavailable'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {selectedVehicle.health?.isCharging ? 'Charging' : selectedVehicle.health?.internetStatus || 'Status unknown'}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
