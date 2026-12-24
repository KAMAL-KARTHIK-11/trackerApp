import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Circle,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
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
  Radio,
  WifiOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  computeVehicleStatus,
  formatDistance,
  formatLocationSource,
  formatRelativeTime,
  getStatusDisplay,
  haversineDistanceKm,
} from '../lib/geo';
import type { Destination, Vehicle } from '../types/tracker';
import {
  createDestinationDivIcon,
  createOwnerPinDivIcon,
  createTruckDivIcon,
  getVehicleColor,
} from './map/truckMarker';

const DEFAULT_CENTER: [number, number] = [17.385, 78.4867]; // Hyderabad default only when no vehicle coordinates exist

const OSM_STANDARD_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_STANDARD_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

const OPEN_TOPO_URL = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
const OPEN_TOPO_ATTRIBUTION =
  'Map data: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, SRTM | Map style: &copy; <a href="https://opentopomap.org" target="_blank" rel="noopener noreferrer">OpenTopoMap</a>';

interface MapEventsHandlerProps {
  pickDestinationMode: boolean;
  relocatePinMode: boolean;
  onPickCoordinate?: (coords: { lat: number; lng: number }) => void;
  onRelocateOwner?: (coords: { lat: number; lng: number }) => void;
}

const MapEventsHandler: React.FC<MapEventsHandlerProps> = ({
  pickDestinationMode,
  relocatePinMode,
  onPickCoordinate,
  onRelocateOwner,
}) => {
  useMapEvents({
    click(ev) {
      const coords = { lat: ev.latlng.lat, lng: ev.latlng.lng };
      if (pickDestinationMode && onPickCoordinate) {
        onPickCoordinate(coords);
      } else if (relocatePinMode && onRelocateOwner) {
        onRelocateOwner(coords);
      }
    },
  });
  return null;
};

interface MapSizeObserverProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Ensures Leaflet tiles resize properly when tabs switch or Android WebView viewport changes.
 */
const MapSizeObserver: React.FC<MapSizeObserverProps> = ({ containerRef }) => {
  const map = useMap();

  useEffect(() => {
    const id = window.setTimeout(() => map.invalidateSize(), 120);
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return () => window.clearTimeout(id);
    }
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(el);
    return () => {
      window.clearTimeout(id);
      observer.disconnect();
    };
  }, [map, containerRef]);

  return null;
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
    if (!followSelected || selLat == null || selLng == null) return;
    map.panTo([selLat, selLng], { animate: true, duration: 0.45 });
  }, [map, followSelected, selLat, selLng]);

  useEffect(() => {
    if (focusSelectionSignal === 0 || selLat == null || selLng == null) return;
    const currentZoom = map.getZoom();
    map.flyTo([selLat, selLng], currentZoom < 14 ? 15 : currentZoom, {
      duration: 0.5,
    });
  }, [map, focusSelectionSignal, selLat, selLng]);

  useEffect(() => {
    if (focusOwnerSignal === 0 || ownerLat == null || ownerLng == null) return;
    map.flyTo([ownerLat, ownerLng], 15, { duration: 0.5 });
  }, [map, focusOwnerSignal, ownerLat, ownerLng]);

  useEffect(() => {
    if (recenterSignal === 0) return;
    if (selLat != null && selLng != null) {
      map.flyTo([selLat, selLng], 15, { duration: 0.5 });
    } else if (activeDestination) {
      map.flyTo([activeDestination.lat, activeDestination.lng], 14, { duration: 0.5 });
    } else if (ownerLat != null && ownerLng != null) {
      map.flyTo([ownerLat, ownerLng], 14, { duration: 0.5 });
    }
  }, [map, recenterSignal, selLat, selLng, activeDestination, ownerLat, ownerLng]);

  useEffect(() => {
    if (fitAllSignal === 0) return;
    const points: [number, number][] = [];
    vehicles.forEach((v) => {
      if (v.currentLocation) {
        points.push([v.currentLocation.lat, v.currentLocation.lng]);
      }
    });
    if (activeDestination) {
      points.push([activeDestination.lat, activeDestination.lng]);
    }
    if (ownerLat != null && ownerLng != null) {
      points.push([ownerLat, ownerLng]);
    }
    if (points.length === 1) {
      map.flyTo(points[0], 14, { duration: 0.5 });
    } else if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), { padding: [56, 56], maxZoom: 16 });
    }
  }, [map, fitAllSignal, vehicles, activeDestination, ownerLat, ownerLng]);

  useEffect(() => {
    if (zoomDeltaSignal.seq === 0) return;
    const nextZoom = Math.max(3, Math.min(19, map.getZoom() + zoomDeltaSignal.delta));
    map.setZoom(nextZoom);
  }, [map, zoomDeltaSignal]);

  return null;
};

interface VehicleTruckMarkerProps {
  vehicle: Vehicle;
  color: string;
  isSelected: boolean;
  onSelect: (vehicleId: string) => void;
  onOpenDestinations?: () => void;
  activeDestination: Destination | null;
}

/**
 * Updates position and rotation smoothly in place via Leaflet marker instance
 * without remounting the map or reloading tiles.
 */
const VehicleTruckMarker: React.FC<VehicleTruckMarkerProps> = ({
  vehicle,
  color,
  isSelected,
  onSelect,
  onOpenDestinations,
  activeDestination,
}) => {
  const markerRef = useRef<L.Marker | null>(null);
  const loc = vehicle.currentLocation;
  const lat = loc?.lat ?? null;
  const lng = loc?.lng ?? null;
  const roundedBearing =
    loc?.bearing != null && Number.isFinite(loc.bearing)
      ? Math.round(((loc.bearing % 360) + 360) % 360)
      : null;

  const status = computeVehicleStatus(vehicle);
  const statusInfo = getStatusDisplay(status);

  const icon = useMemo(
    () =>
      createTruckDivIcon({
        label: vehicle.displayName,
        bodyColor: color,
        tone: statusInfo.tone,
        bearing: roundedBearing,
        isSelected,
      }),
    [vehicle.displayName, color, statusInfo.tone, roundedBearing, isSelected]
  );

  // Move existing Leaflet marker cleanly when live GPS coordinates update
  useEffect(() => {
    if (markerRef.current && lat != null && lng != null) {
      markerRef.current.setLatLng([lat, lng]);
    }
  }, [lat, lng]);

  if (lat == null || lng == null || !loc) return null;

  const distToDestKm = activeDestination
    ? haversineDistanceKm(lat, lng, activeDestination.lat, activeDestination.lng)
    : null;

  return (
    <Marker
      ref={markerRef}
      position={[lat, lng]}
      icon={icon}
      zIndexOffset={isSelected ? 600 : 200}
      eventHandlers={{
        click: () => onSelect(vehicle.id),
      }}
    >
      <Popup minWidth={230} maxWidth={280}>
        <div className="space-y-2 text-xs text-slate-800">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: color }}
                />
                <span className="font-bold text-sm text-slate-900 truncate">
                  {vehicle.displayName}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-slate-500">
                Reg: {vehicle.plateOrTag || 'Not set'}
              </div>
            </div>
            <span
              className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                statusInfo.tone === 'green'
                  ? 'bg-emerald-100 text-emerald-800'
                  : statusInfo.tone === 'amber'
                    ? 'bg-amber-100 text-amber-800'
                    : statusInfo.tone === 'red'
                      ? 'bg-red-100 text-red-800'
                      : 'bg-slate-100 text-slate-700'
              }`}
            >
              {statusInfo.label}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-slate-200 pt-2 text-[11px]">
            <div>
              <span className="text-slate-500 block">Driver</span>
              <span className="font-semibold text-slate-900">
                {vehicle.driverName || 'No driver paired'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Battery</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {vehicle.health?.batteryLevel != null
                  ? `${Math.round(vehicle.health.batteryLevel)}%${vehicle.health.isCharging ? ' ⚡' : ''}`
                  : 'Unavailable'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Speed</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {loc.speed != null ? `${Math.round(loc.speed)} km/h` : '—'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Heading</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {roundedBearing != null ? `${roundedBearing}°` : '—'}
              </span>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-2 text-[11px]">
            <span className="text-slate-500 block">Last updated location</span>
            <span className="font-mono text-slate-900 tabular-nums">
              {lat.toFixed(5)}, {lng.toFixed(5)}
            </span>
            <span className="block text-slate-500 mt-0.5">
              {formatLocationSource(loc.source)} · {formatRelativeTime(loc.timestamp)}
            </span>
            {distToDestKm != null && activeDestination && (
              <span className="block text-[#0F2557] font-semibold mt-1">
                {formatDistance(distToDestKm)} from {activeDestination.name}
              </span>
            )}
          </div>

          {onOpenDestinations && (
            <button
              type="button"
              onClick={onOpenDestinations}
              className="w-full mt-1 rounded-lg bg-[#0F2557] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#193a82]"
            >
              Manage Destination &amp; Alerts
            </button>
          )}
        </div>
      </Popup>
    </Marker>
  );
};

export interface LiveTrackingMapProps {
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
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const [followSelected, setFollowSelected] = useState(true);
  const [showDestinationLine, setShowDestinationLine] = useState(true);
  const [mapStyle, setMapStyle] = useState<'osm' | 'topo'>('osm');
  const [relocatePinMode, setRelocatePinMode] = useState(false);
  const [locatingOwner, setLocatingOwner] = useState(false);
  const [focusSelectionSignal, setFocusSelectionSignal] = useState(0);
  const [focusOwnerSignal, setFocusOwnerSignal] = useState(0);
  const [fitAllSignal, setFitAllSignal] = useState(0);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [zoomDeltaSignal, setZoomDeltaSignal] = useState({ seq: 0, delta: 0 });
  const [tileErrorCount, setTileErrorCount] = useState(0);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0] ?? null,
    [vehicles, selectedVehicleId]
  );

  // Consistent color assignment for each registered vehicle (supports 5-7+ trucks distinctly)
  const vehicleColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    vehicles.forEach((v, idx) => {
      map[v.id] = getVehicleColor(idx);
    });
    return map;
  }, [vehicles]);

  const selectedTarget = useMemo(() => {
    if (activeDestination) {
      return {
        lat: activeDestination.lat,
        lng: activeDestination.lng,
        label: activeDestination.name,
      };
    }
    if (ownerPosition) {
      return {
        lat: ownerPosition.lat,
        lng: ownerPosition.lng,
        label: 'My Position (Owner)',
      };
    }
    return null;
  }, [activeDestination, ownerPosition]);

  const directDistanceKm = useMemo(() => {
    if (!selectedVehicle?.currentLocation || !selectedTarget) return null;
    return haversineDistanceKm(
      selectedVehicle.currentLocation.lat,
      selectedVehicle.currentLocation.lng,
      selectedTarget.lat,
      selectedTarget.lng
    );
  }, [selectedVehicle, selectedTarget]);

  const initialCenter = useMemo<[number, number]>(() => {
    if (selectedVehicle?.currentLocation) {
      return [selectedVehicle.currentLocation.lat, selectedVehicle.currentLocation.lng];
    }
    const firstWithLoc = vehicles.find((v) => v.currentLocation);
    if (firstWithLoc?.currentLocation) {
      return [firstWithLoc.currentLocation.lat, firstWithLoc.currentLocation.lng];
    }
    if (activeDestination) {
      return [activeDestination.lat, activeDestination.lng];
    }
    if (ownerPosition) {
      return [ownerPosition.lat, ownerPosition.lng];
    }
    return DEFAULT_CENTER;
    // Freeze initial mount center so live GPS updates never reset user panning
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ownerIcon = useMemo(() => createOwnerPinDivIcon(), []);
  const destinationIcon = useMemo(
    () =>
      activeDestination
        ? createDestinationDivIcon(activeDestination.name, activeDestination.alertRadiusKm)
        : null,
    [activeDestination]
  );

  // Straight-line dashed reference connectors (no external routing API required)
  const connectorLines = useMemo(() => {
    if (!showDestinationLine) return [];
    return vehicles
      .filter((v) => Boolean(v.currentLocation))
      .map((v) => {
        const dest =
          activeDestinationsByVehicle?.[v.id] ??
          (v.id === selectedVehicle?.id ? activeDestination : null);
        const target = dest
          ? { lat: dest.lat, lng: dest.lng }
          : ownerPosition
            ? { lat: ownerPosition.lat, lng: ownerPosition.lng }
            : null;
        if (!target || !v.currentLocation) return null;
        return {
          vehicleId: v.id,
          color: vehicleColorMap[v.id] || '#0F2557',
          isPrimary: v.id === selectedVehicle?.id,
          positions: [
            [v.currentLocation.lat, v.currentLocation.lng],
            [target.lat, target.lng],
          ] as [number, number][],
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [
    showDestinationLine,
    vehicles,
    activeDestinationsByVehicle,
    activeDestination,
    ownerPosition,
    selectedVehicle,
    vehicleColorMap,
  ]);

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

  const selectedStatus = selectedVehicle ? computeVehicleStatus(selectedVehicle) : null;
  const selectedStatusInfo = selectedStatus ? getStatusDisplay(selectedStatus) : null;

  if (!isOnline) {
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
                Offline Coordinate View
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Displaying cached last-known vehicle coordinates. OpenStreetMap tiles resume automatically once internet reconnects.
              </p>
            </div>
          </div>
        </div>

        <div className="my-auto grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto py-3">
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
                    <span className="inline-flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: vehicleColorMap[v.id] || '#0F2557' }}
                      />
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
          Direct Haversine distance to active destination:{' '}
          <strong className="font-mono text-slate-900 dark:text-white tabular-nums">
            {formatDistance(directDistanceKm)}
          </strong>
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
              const truckColor = vehicleColorMap[v.id] || '#0F2557';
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
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/70"
                    style={{ backgroundColor: truckColor }}
                    title={`${st.label}`}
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

      {/* Map Viewport (isolated stacking context so Leaflet panes stay below app modals) */}
      <div
        ref={mapContainerRef}
        className={`relative w-full ${heightClassName} isolate z-0`}
      >
        <MapContainer
          center={initialCenter}
          zoom={13}
          minZoom={3}
          maxZoom={19}
          zoomControl={false}
          scrollWheelZoom
          style={{ width: '100%', height: '100%' }}
        >
          <TileLayer
            key={mapStyle}
            url={mapStyle === 'osm' ? OSM_STANDARD_URL : OPEN_TOPO_URL}
            attribution={
              mapStyle === 'osm' ? OSM_STANDARD_ATTRIBUTION : OPEN_TOPO_ATTRIBUTION
            }
            maxZoom={mapStyle === 'osm' ? 19 : 17}
            keepBuffer={2}
            eventHandlers={{
              tileerror: () => setTileErrorCount((c) => c + 1),
              tileload: () => setTileErrorCount(0),
            }}
          />

          <MapSizeObserver containerRef={mapContainerRef} />

          <MapEventsHandler
            pickDestinationMode={pickDestinationMode}
            relocatePinMode={relocatePinMode}
            onPickCoordinate={onMapPickCoordinate}
            onRelocateOwner={(coords) => {
              onRelocateOwnerPosition?.(coords);
              setRelocatePinMode(false);
            }}
          />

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

          {/* Dashed Direct Distance Connector Lines (pure GPS coordinates, no routing API) */}
          {connectorLines.map((line) => (
            <Polyline
              key={`line-${line.vehicleId}`}
              positions={line.positions}
              pathOptions={{
                color: line.isPrimary ? '#0F2557' : line.color,
                weight: line.isPrimary ? 3 : 2,
                opacity: line.isPrimary ? 0.78 : 0.48,
                dashArray: '8 8',
              }}
            />
          ))}

          {/* Active Destination Geofence Radius Circle */}
          {activeDestination && (
            <Circle
              center={[activeDestination.lat, activeDestination.lng]}
              radius={Math.max(100, activeDestination.alertRadiusKm * 1000)}
              pathOptions={{
                color: '#0F2557',
                weight: 2,
                opacity: 0.7,
                fillColor: '#0F2557',
                fillOpacity: 0.08,
              }}
            />
          )}

          {/* Custom Rotating Truck SVG Markers for all registered vehicles */}
          {vehicles.map((v) => (
            <VehicleTruckMarker
              key={v.id}
              vehicle={v}
              color={vehicleColorMap[v.id] || '#0F2557'}
              isSelected={v.id === selectedVehicle?.id}
              onSelect={handleSelectAndFocusVehicle}
              onOpenDestinations={onOpenDestinations}
              activeDestination={
                activeDestinationsByVehicle?.[v.id] ??
                (v.id === selectedVehicle?.id ? activeDestination : null)
              }
            />
          ))}

          {/* Owner's Local Relocatable Pin (Strictly Private to Owner) */}
          {ownerPosition && (
            <Marker
              position={[ownerPosition.lat, ownerPosition.lng]}
              icon={ownerIcon}
              zIndexOffset={450}
            >
              <Popup>
                <div className="text-xs text-slate-800">
                  <div className="font-bold text-slate-900">My Position (Owner Only)</div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-600 tabular-nums">
                    {ownerPosition.lat.toFixed(5)}, {ownerPosition.lng.toFixed(5)}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Stored locally and never shared with drivers.
                  </p>
                </div>
              </Popup>
            </Marker>
          )}

          {/* Active Destination Marker */}
          {activeDestination && destinationIcon && (
            <Marker
              position={[activeDestination.lat, activeDestination.lng]}
              icon={destinationIcon}
              zIndexOffset={400}
            >
              <Popup>
                <div className="text-xs text-slate-800">
                  <div className="font-bold text-slate-900">{activeDestination.name}</div>
                  {activeDestination.address && (
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {activeDestination.address}
                    </div>
                  )}
                  <div className="mt-1 font-mono text-[11px] text-slate-600 tabular-nums">
                    {activeDestination.lat.toFixed(5)}, {activeDestination.lng.toFixed(5)}
                  </div>
                  <div className="mt-1 text-[11px] font-semibold text-[#0F2557]">
                    Alert radius: {activeDestination.alertRadiusKm} km
                  </div>
                </div>
              </Popup>
            </Marker>
          )}
        </MapContainer>

        {/* Subtle tile-load warning if OpenStreetMap tile server is unreachable */}
        {tileErrorCount >= 4 && (
          <div className="absolute bottom-8 left-3 right-16 z-[500] rounded-xl bg-amber-50/95 border border-amber-200 px-3 py-2 text-[11px] text-amber-900 shadow-sm">
            Map tiles are taking longer to load. Live vehicle GPS positions and proximity alerts continue working normally.
          </div>
        )}

        {/* Pick / Relocate on Map Banner */}
        {(pickDestinationMode || relocatePinMode) && (
          <div className="absolute top-3 left-3 right-16 z-[500] rounded-xl bg-[#0F2557] text-white px-4 py-2.5 text-xs font-medium shadow-lg">
            {pickDestinationMode
              ? 'Tap anywhere on the map to set the destination coordinates.'
              : 'Tap anywhere on the map to relocate your Owner position pin (private to you — never shared with drivers).'}
          </div>
        )}

        {/* Right Floating Map Controls */}
        <div className="absolute top-3 right-3 z-[500] flex flex-col gap-1.5">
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
            onClick={() => setMapStyle((m) => (m === 'osm' ? 'topo' : 'osm'))}
            title={mapStyle === 'osm' ? 'Switch to OpenTopoMap view' : 'Switch to OpenStreetMap view'}
            aria-label="Toggle map style"
            className={`w-10 h-10 rounded-xl border shadow-sm flex items-center justify-center transition-colors ${
              mapStyle === 'topo'
                ? 'bg-[#0F2557] border-[#0F2557] text-white'
                : 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Layers className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowDestinationLine((r) => !r)}
            title={showDestinationLine ? 'Hide distance line' : 'Show distance line'}
            aria-label="Toggle distance line"
            className={`w-10 h-10 rounded-xl border shadow-sm flex items-center justify-center transition-colors ${
              showDestinationLine
                ? 'bg-[#0F2557] border-[#0F2557] text-white'
                : 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            {showDestinationLine ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Bottom Vehicle Telemetry Drawer */}
      {selectedVehicle && selectedStatusInfo && (
        <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{
                    backgroundColor: vehicleColorMap[selectedVehicle.id] || '#0F2557',
                  }}
                />
                <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                  {selectedVehicle.displayName}
                </h3>
                {selectedVehicle.plateOrTag && (
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {selectedVehicle.plateOrTag}
                  </span>
                )}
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
                Destination
              </div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white truncate">
                {selectedTarget ? selectedTarget.label : 'Not set'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Direct Distance
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {formatDistance(directDistanceKm)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {directDistanceKm != null ? 'Haversine GPS distance' : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Alert Radius
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {activeDestination ? `${activeDestination.alertRadiusKm} km` : 'Not set'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeDestination ? 'Auto-alert active' : 'Set destination for alerts'}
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
                {selectedVehicle.health?.isCharging
                  ? 'Charging'
                  : selectedVehicle.health?.internetStatus || 'Status unknown'}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
