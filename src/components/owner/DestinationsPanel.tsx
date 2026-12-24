import React, { useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  Bell,
  CheckCircle2,
  Crosshair,
  MapPin,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  deleteDestination,
  saveDestination,
  setActiveDestination,
  updateVehicleAlertConfig,
} from '../../lib/firestoreService';
import { formatDistance, haversineDistanceKm } from '../../lib/geo';
import { resetGeofenceState } from '../../lib/offlineStore';
import {
  DEFAULT_ALERT_CONFIG,
  type Destination,
  type Vehicle,
  type VehicleAlertConfig,
} from '../../types/tracker';
import { GOOGLE_MAPS_API_KEY } from '../../lib/mapsConfig';
import { PlacesSearchBox } from '../LiveTrackingMap';

const PRESET_RADII = [1, 2, 5, 10];

interface DestinationsPanelProps {
  vehicle: Vehicle;
  destinations: Destination[];
  canEdit: boolean;
  isOnline: boolean;
  pickedCoords: { lat: number; lng: number } | null;
  onStartMapPick: () => void;
  onClearPickedCoords: () => void;
  onToast: (msg: string) => void;
}

export const DestinationsPanel: React.FC<DestinationsPanelProps> = ({
  vehicle,
  destinations,
  canEdit,
  isOnline,
  pickedCoords,
  onStartMapPick,
  onClearPickedCoords,
  onToast,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [radiusKm, setRadiusKm] = useState(5);
  const [saving, setSaving] = useState(false);
  const [locatingSelf, setLocatingSelf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const alertConfig: VehicleAlertConfig = {
    ...DEFAULT_ALERT_CONFIG,
    ...(vehicle.alertConfig || {}),
  };

  // Sync map-picked coordinate into form when user taps on map
  React.useEffect(() => {
    if (pickedCoords) {
      setLat(pickedCoords.lat.toFixed(6));
      setLng(pickedCoords.lng.toFixed(6));
      if (!name) setName('Pinned Location');
      onClearPickedCoords();
    }
  }, [pickedCoords, name, onClearPickedCoords]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setAddress('');
    setLat('');
    setLng('');
    setRadiusKm(5);
    setError(null);
  };

  const handleEdit = (dest: Destination) => {
    setEditingId(dest.id);
    setName(dest.name);
    setAddress(dest.address || '');
    setLat(dest.lat.toFixed(6));
    setLng(dest.lng.toFixed(6));
    setRadiusKm(dest.alertRadiusKm);
    setError(null);
  };

  const useOwnerLocalPosition = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      return;
    }
    setLocatingSelf(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        if (!name.trim()) setName('My Current Destination');
        setLocatingSelf(false);
        onToast('Coordinates filled locally for destination only (never shared with drivers).');
      },
      (geoErr) => {
        setLocatingSelf(false);
        setError(`Unable to read device position: ${geoErr.message}`);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSaveDestination = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    if (!name.trim()) {
      setError('Destination name is required.');
      return;
    }
    if (
      Number.isNaN(parsedLat) ||
      Number.isNaN(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      setError('Enter valid latitude (-90 to 90) and longitude (-180 to 180).');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await saveDestination({
        vehicleId: vehicle.id,
        ownerId: vehicle.ownerId,
        destinationId: editingId || undefined,
        name: name.trim(),
        address: address.trim(),
        lat: parsedLat,
        lng: parsedLng,
        alertRadiusKm: Math.max(0.1, Number(radiusKm) || 5),
        setActive: true,
      });
      resetGeofenceState(vehicle.id);
      onToast(editingId ? 'Destination updated and geofence reset.' : 'Destination saved and set active.');
      resetForm();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save destination.');
    } finally {
      setSaving(false);
    }
  };

  const handleActivate = async (dest: Destination) => {
    await setActiveDestination(vehicle.id, dest.id);
    resetGeofenceState(vehicle.id);
    onToast(`Active destination changed to ${dest.name}. Alert state reset.`);
  };

  const handleDelete = async (dest: Destination) => {
    await deleteDestination(vehicle.id, dest.id, vehicle.activeDestinationId === dest.id);
    resetGeofenceState(vehicle.id);
    onToast(`Removed destination ${dest.name}.`);
  };

  const toggleAlertFlag = async (key: keyof VehicleAlertConfig) => {
    if (!canEdit) return;
    const next: VehicleAlertConfig = {
      ...alertConfig,
      [key]: !alertConfig[key],
    };
    await updateVehicleAlertConfig(vehicle.id, next);
    onToast('Alert preferences updated.');
  };

  const toggleThreshold = async (km: number) => {
    if (!canEdit) return;
    const set = new Set(alertConfig.thresholdsKm);
    if (set.has(km)) {
      set.delete(km);
    } else {
      set.add(km);
    }
    const sorted = Array.from(set).sort((a, b) => b - a);
    await updateVehicleAlertConfig(vehicle.id, {
      ...alertConfig,
      thresholdsKm: sorted,
    });
    onToast('Proximity thresholds saved.');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Saved Destinations & Add/Edit Form */}
      <div className="lg:col-span-7 space-y-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Saved Destinations — {vehicle.displayName}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Owner-only delivery checkpoints. Drivers never receive destination coordinates or proximity notifications.
              </p>
            </div>
          </div>

          {destinations.length === 0 ? (
            <div className="mt-5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
              <MapPin className="w-6 h-6 mx-auto text-slate-400" />
              <p className="mt-2 text-sm font-semibold text-slate-700 dark:text-slate-300">
                No destinations configured yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Add a College, Warehouse, Home, or Customer address below to enable Haversine distance and arrival alerts.
              </p>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {destinations.map((dest) => {
                const isActive = vehicle.activeDestinationId === dest.id || dest.isActive;
                const distKm = vehicle.currentLocation
                  ? haversineDistanceKm(
                      vehicle.currentLocation.lat,
                      vehicle.currentLocation.lng,
                      dest.lat,
                      dest.lng
                    )
                  : null;
                return (
                  <div
                    key={dest.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {dest.name}
                        </span>
                        {isActive && (
                          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Active
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        {dest.address || `${dest.lat.toFixed(5)}, ${dest.lng.toFixed(5)}`} · Alert
                        radius {dest.alertRadiusKm} km
                        {distKm != null ? ` · Currently ${formatDistance(distKm)} away` : ''}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-2 shrink-0">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => void handleActivate(dest)}
                            className="min-h-[36px] rounded-lg bg-[#0F2557] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#193a82] whitespace-nowrap"
                          >
                            Set Active
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleEdit(dest)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                          aria-label={`Edit ${dest.name}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(dest)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                          aria-label={`Delete ${dest.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {canEdit && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {editingId ? 'Edit Destination' : 'Add New Destination'}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Search a real place, tap a point on the Live Map, or enter coordinates manually.
            </p>

            {isOnline && GOOGLE_MAPS_API_KEY ? (
              <div className="mt-4">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Search Place (Google Maps Places)
                </label>
                <APIProvider apiKey={GOOGLE_MAPS_API_KEY} language="en" region="IN">
                  <PlacesSearchBox
                    onPlaceSelected={(place) => {
                      setName(place.name);
                      setAddress(place.address);
                      setLat(place.lat.toFixed(6));
                      setLng(place.lng.toFixed(6));
                    }}
                  />
                </APIProvider>
              </div>
            ) : isOnline ? (
              <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                Google Places search is unavailable because <code className="font-mono font-semibold">VITE_GOOGLE_MAPS_API_KEY</code> is not configured. Use manual coordinates or your current GPS position below.
              </div>
            ) : null}

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onStartMapPick}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <MapPin className="w-3.5 h-3.5" />
                Pick on Map
              </button>
              <button
                type="button"
                onClick={useOwnerLocalPosition}
                disabled={locatingSelf}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Crosshair className="w-3.5 h-3.5" />
                {locatingSelf ? 'Locating...' : 'Use My Current Location'}
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveDestination(e)} className="mt-4 space-y-4">
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Destination Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="College, Home, Warehouse..."
                    className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Address / Note
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Main Gate, Banjara Hills"
                    className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Latitude *
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={lat}
                    onChange={(e) => setLat(e.target.value)}
                    placeholder="17.385044"
                    className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 font-mono text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Longitude *
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={lng}
                    onChange={(e) => setLng(e.target.value)}
                    placeholder="78.486671"
                    className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 font-mono text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Alert Radius (km)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min={0.1}
                    max={500}
                    value={radiusKm}
                    onChange={(e) => setRadiusKm(Number(e.target.value))}
                    className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 font-mono text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-slate-500 dark:text-slate-400">Quick radius:</span>
                {PRESET_RADII.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRadiusKm(r)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      radiusKm === r
                        ? 'bg-[#0F2557] text-white'
                        : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {r} km
                  </button>
                ))}
              </div>

              <div className="pt-2 flex items-center gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#0F2557] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#193a82] disabled:opacity-60"
                >
                  <Plus className="w-4 h-4" />
                  {saving ? 'Saving...' : editingId ? 'Update Destination' : 'Save & Set Active'}
                </button>
                {editingId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Owner-Only Alert Thresholds & Channel Rules */}
      <div className="lg:col-span-5 space-y-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <Bell className="w-5 h-5 text-[#0F2557] dark:text-blue-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Owner Delivery Alert Rules
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Alerts evaluate live Firebase coordinates and offline SMS coordinates locally with GPS accuracy filtering and departure hysteresis.
          </p>

          <div className="mt-5">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Approach Distance Thresholds
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {[10, 5, 2, 1, 0.5].map((km) => {
                const enabled = alertConfig.thresholdsKm.includes(km);
                return (
                  <button
                    key={km}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => void toggleThreshold(km)}
                    className={`min-h-[38px] rounded-xl px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors ${
                      enabled
                        ? 'bg-[#0F2557] text-white'
                        : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {km < 1 ? `${km * 1000} m` : `${km} km`}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            {(
              [
                ['pushEnabled', 'Browser / Push Notifications', 'Notify immediately on this device'],
                [
                  'smsEnabled',
                  'SMS Alert Channel',
                  'Marks SMS gateway dispatch intent (requires server SMS gateway credentials)',
                ],
                ['proximityAlerts', 'Proximity Threshold Alerts', 'When entering 10 / 5 / 2 / 1 km zone'],
                ['arrivalAlerts', 'Arrival Alerts', 'When vehicle reaches destination (< 250 m)'],
                ['departureAlerts', 'Departure Alerts', 'When vehicle leaves destination (+120 m hysteresis)'],
                ['sosAlerts', 'Emergency SOS Alerts', 'High-priority alert from Driver Mode'],
                ['lowBatteryAlerts', 'Low Battery Warnings', 'When driver phone drops below 15%'],
                ['connectionLossAlerts', 'Connection Loss Warnings', 'When driver goes offline or GPS becomes stale'],
              ] as Array<[keyof VehicleAlertConfig, string, string]>
            ).map(([key, label, sub]) => (
              <label
                key={key}
                className="flex items-start justify-between gap-4 cursor-pointer py-1"
              >
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-white">{label}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">{sub}</div>
                </div>
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={Boolean(alertConfig[key])}
                  onChange={() => void toggleAlertFlag(key)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-[#0F2557] focus:ring-[#0F2557]"
                />
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
