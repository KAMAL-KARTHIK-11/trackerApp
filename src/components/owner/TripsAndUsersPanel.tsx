import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Battery,
  CalendarClock,
  Check,
  Copy,
  Download,
  Printer,
  Search,
  Signal,
  Trash2,
  UserPlus,
  Users,
  Wifi,
} from 'lucide-react';
import {
  addAuthorizedUser,
  deleteVehicleTrip,
  exportTripsToCsv,
  listAuthorizedUsers,
  listVehicleTrips,
  revokeAuthorizedUser,
  updateVehicleSchedule,
} from '../../lib/firestoreService';
import {
  computeVehicleStatus,
  formatDuration,
  formatLocationSource,
  formatRelativeTime,
  getStatusDisplay,
  isWithinSchedule,
} from '../../lib/geo';
import {
  DEFAULT_SCHEDULE,
  type AuthorizedUserAccess,
  type Trip,
  type Vehicle,
  type VehicleSchedule,
} from '../../types/tracker';

const ALL_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

// ============================================================================
// Trip History & Exportable Reports
// ============================================================================
export const TripReportsView: React.FC<{
  vehicles: Vehicle[];
  selectedVehicleId: string | null;
  currentUid: string;
  onToast: (msg: string) => void;
}> = ({ vehicles, selectedVehicleId, currentUid, onToast }) => {
  const [filterVehicleId, setFilterVehicleId] = useState<string>(selectedVehicleId || 'ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(false);

  const loadTrips = async () => {
    setLoading(true);
    try {
      const targetVehicles =
        filterVehicleId === 'ALL'
          ? vehicles
          : vehicles.filter((v) => v.id === filterVehicleId);
      const lists = await Promise.all(targetVehicles.map((v) => listVehicleTrips(v.id)));
      const merged = lists.flat().sort((a, b) => b.startTime - a.startTime);
      setTrips(merged);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (vehicles.length > 0) {
      void loadTrips();
    } else {
      setTrips([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterVehicleId, vehicles.length]);

  const filteredTrips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return trips;
    return trips.filter(
      (t) =>
        t.vehicleName.toLowerCase().includes(q) ||
        (t.driverName || '').toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q)
    );
  }, [trips, searchQuery]);

  const totals = useMemo(() => {
    const totalKm = filteredTrips.reduce((sum, t) => sum + t.distanceKm, 0);
    const totalSec = filteredTrips.reduce((sum, t) => sum + t.durationSec, 0);
    const totalStops = filteredTrips.reduce((sum, t) => sum + t.stopsCount, 0);
    return { totalKm, totalSec, totalStops };
  }, [filteredTrips]);

  const handleDeleteTrip = async (trip: Trip) => {
    await deleteVehicleTrip(trip.vehicleId, trip.id);
    setTrips((prev) => prev.filter((t) => t.id !== trip.id));
    onToast('Trip record deleted.');
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Trip History &amp; Fleet Reports
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Recorded from real Driver Mode tracking sessions. Distance is computed from sampled GPS points.
            </p>
          </div>
          <div className="flex items-center gap-2 no-print">
            <button
              type="button"
              disabled={filteredTrips.length === 0}
              onClick={() => {
                exportTripsToCsv(filteredTrips);
                onToast('Exported trip report as CSV.');
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#0F2557] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#193a82] disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              disabled={filteredTrips.length === 0}
              onClick={() => window.print()}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Recorded Trips</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {filteredTrips.length}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Distance</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {totals.totalKm.toFixed(2)} km
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Duration</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {formatDuration(totals.totalSec)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Detected Stops</div>
            <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {totals.totalStops}
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="mt-5 flex flex-col sm:flex-row gap-3 no-print">
          <select
            value={filterVehicleId}
            onChange={(e) => setFilterVehicleId(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white"
          >
            <option value="ALL">All Vehicles</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.displayName}
              </option>
            ))}
          </select>

          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by vehicle, driver, or trip ID..."
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-10 pr-3.5 text-sm text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {/* Trip Table */}
        <div className="mt-5 overflow-x-auto">
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading trip records...</div>
          ) : filteredTrips.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No trips recorded yet. Trips are created automatically when a paired driver starts tracking in Driver Mode.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4">Vehicle &amp; Driver</th>
                  <th className="py-2.5 px-3">Started</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Distance</th>
                  <th className="py-2.5 px-3 text-right">Duration</th>
                  <th className="py-2.5 px-3 text-right">Samples</th>
                  <th className="py-2.5 pl-3 text-right no-print">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filteredTrips.map((trip) => (
                  <tr
                    key={trip.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {trip.vehicleName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {trip.driverName || 'Driver'} · {trip.communicationMethod || 'Firebase'}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {new Date(trip.startTime).toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-xs font-semibold whitespace-nowrap">
                      <span
                        className={
                          trip.status === 'ACTIVE'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }
                      >
                        {trip.status === 'ACTIVE' ? 'In Progress' : 'Completed'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                      {trip.distanceKm.toFixed(2)} km
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {formatDuration(trip.durationSec)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {trip.points.length}
                    </td>
                    <td className="py-3 pl-3 text-right no-print">
                      {trip.ownerId === currentUid && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteTrip(trip)}
                          className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50"
                          aria-label="Delete trip"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Schedule & Vehicle Health Diagnostics
// ============================================================================
export const ScheduleAndHealthView: React.FC<{
  vehicle: Vehicle;
  canEdit: boolean;
  onToast: (msg: string) => void;
}> = ({ vehicle, canEdit, onToast }) => {
  const [schedule, setSchedule] = useState<VehicleSchedule>({
    ...DEFAULT_SCHEDULE,
    ...(vehicle.schedule || {}),
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSchedule({ ...DEFAULT_SCHEDULE, ...(vehicle.schedule || {}) });
  }, [vehicle.id, vehicle.schedule]);

  const status = computeVehicleStatus(vehicle);
  const statusInfo = getStatusDisplay(status);
  const schedEval = isWithinSchedule(schedule);

  const warnings: string[] = [];
  if (vehicle.health?.batteryLevel != null && vehicle.health.batteryLevel <= 20) {
    warnings.push(`Low driver battery (${Math.round(vehicle.health.batteryLevel)}%).`);
  }
  if (vehicle.health?.gpsStatus === 'DENIED' || vehicle.health?.gpsStatus === 'UNAVAILABLE') {
    warnings.push('Driver GPS is disabled or permission was denied.');
  }
  if (vehicle.health?.internetStatus === 'OFFLINE') {
    warnings.push('Driver device is currently offline. Use SMS fallback if needed.');
  }
  if (status === 'STALE_LOCATION') {
    warnings.push('Last received location is stale (> 3 minutes old).');
  }
  if (status === 'TRACKING_STOPPED' || status === 'DISCONNECTED') {
    warnings.push(statusInfo.description);
  }

  const toggleDay = (day: string) => {
    setSchedule((prev) => ({
      ...prev,
      days: prev.days.includes(day)
        ? prev.days.filter((d) => d !== day)
        : [...prev.days, day],
    }));
  };

  const handleSaveSchedule = async () => {
    setSaving(true);
    try {
      await updateVehicleSchedule(vehicle.id, schedule);
      onToast(`Tracking schedule saved for ${vehicle.displayName}.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Health Diagnostics */}
      <div className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex items-center gap-2.5">
          <Activity className="w-5 h-5 text-[#0F2557] dark:text-blue-400" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Vehicle Health — {vehicle.displayName}
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Reported directly from the paired driver smartphone. Unavailable sensors are never shown as healthy.
        </p>

        {warnings.length > 0 && (
          <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-3.5 space-y-1.5">
            {warnings.map((w, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        <div className="mt-5 grid grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3.5">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Battery className="w-3.5 h-3.5" />
              Battery
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums">
              {vehicle.health?.batteryLevel != null
                ? `${Math.round(vehicle.health.batteryLevel)}%`
                : 'Unavailable'}
            </div>
            <div className="text-[11px] text-slate-500">
              {vehicle.health?.isCharging ? 'Charging' : 'On battery / unknown'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3.5">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Signal className="w-3.5 h-3.5" />
              GPS Provider
            </div>
            <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
              {vehicle.health?.gpsStatus || 'Unavailable'}
            </div>
            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
              {vehicle.currentLocation
                ? `Accuracy ±${Math.round(vehicle.currentLocation.accuracy)} m`
                : 'No fix yet'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3.5">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Wifi className="w-3.5 h-3.5" />
              Internet &amp; Source
            </div>
            <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
              {vehicle.health?.internetStatus || 'Unknown'}
            </div>
            <div className="text-[11px] text-slate-500">
              {formatLocationSource(vehicle.currentLocation?.source)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Last Update</div>
            <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
              {formatRelativeTime(vehicle.currentLocation?.timestamp)}
            </div>
            <div className="text-[11px] text-slate-500">{statusInfo.label}</div>
          </div>
        </div>
      </div>

      {/* Tracking Schedule */}
      <div className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="w-5 h-5 text-[#0F2557] dark:text-blue-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Tracking Schedule
            </h3>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={schedule.enabled}
              onChange={(e) => setSchedule((s) => ({ ...s, enabled: e.target.checked }))}
              className="h-4 w-4 rounded border-slate-300 text-[#0F2557]"
            />
            Enabled
          </label>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Default window: 09:00 – 16:00 (Asia/Kolkata). Currently:{' '}
          <strong className={schedEval.activeNow ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
            {schedEval.activeNow ? 'Inside active window' : 'Outside schedule window'}
          </strong>
          . Schedules never override driver consent or device power state.
        </p>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Start Time
            </label>
            <input
              type="time"
              disabled={!canEdit}
              value={schedule.startTime}
              onChange={(e) => setSchedule((s) => ({ ...s, startTime: e.target.value }))}
              className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              End Time
            </label>
            <input
              type="time"
              disabled={!canEdit}
              value={schedule.endTime}
              onChange={(e) => setSchedule((s) => ({ ...s, endTime: e.target.value }))}
              className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Timezone
            </label>
            <select
              disabled={!canEdit}
              value={schedule.timezone}
              onChange={(e) => setSchedule((s) => ({ ...s, timezone: e.target.value }))}
              className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-white"
            >
              <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
              <option value="UTC">UTC</option>
              <option value="America/New_York">America/New_York</option>
              <option value="Europe/London">Europe/London</option>
              <option value="Asia/Dubai">Asia/Dubai</option>
            </select>
          </div>
        </div>

        <div className="mt-4">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Working Days
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ALL_DAYS.map((day) => {
              const active = schedule.days.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleDay(day)}
                  className={`min-h-[38px] min-w-[48px] rounded-xl text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#0F2557] text-white'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </div>

        {canEdit && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveSchedule()}
            className="mt-5 min-h-[44px] rounded-xl bg-[#0F2557] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#193a82] disabled:opacity-60"
          >
            {saving ? 'Saving Schedule...' : 'Save Schedule'}
          </button>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// Authorized Users (Owner / Admin / Viewer RBAC)
// ============================================================================
export const AuthorizedUsersView: React.FC<{
  vehicle: Vehicle;
  currentUid: string;
  onToast: (msg: string) => void;
}> = ({ vehicle, currentUid, onToast }) => {
  const isOwner = vehicle.ownerId === currentUid;
  const [users, setUsers] = useState<AuthorizedUserAccess[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [userId, setUserId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'VIEWER'>('VIEWER');
  const [saving, setSaving] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);

  const load = async () => {
    if (!isOwner) return;
    const list = await listAuthorizedUsers(vehicle.id);
    setUsers(list);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id, isOwner]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setSaving(true);
    try {
      await addAuthorizedUser({
        vehicle,
        inviteEmail: inviteEmail.trim(),
        userId: userId.trim() || undefined,
        displayName: displayName.trim() || undefined,
        role,
      });
      setInviteEmail('');
      setUserId('');
      setDisplayName('');
      await load();
      onToast(`Granted ${role} access for ${vehicle.displayName}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async (access: AuthorizedUserAccess) => {
    await revokeAuthorizedUser(vehicle, access);
    await load();
    onToast(`Revoked access for ${access.inviteEmail}.`);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex items-center gap-2.5">
          <Users className="w-5 h-5 text-[#0F2557] dark:text-blue-400" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Authorized Users — {vehicle.displayName}
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Owners hold full control. Admins can manage destinations, schedules, and tracking. Viewers can monitor live locations only.
        </p>

        {!isOwner ? (
          <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-300">
            Only the primary Owner of this vehicle can invite or revoke authorized users.
          </div>
        ) : users.length === 0 ? (
          <div className="mt-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
            No additional admins or viewers assigned to {vehicle.displayName} yet.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {users.map((u) => (
              <div key={u.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {u.displayName || u.inviteEmail}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {u.inviteEmail} · Role: {u.role} · {u.status}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevoke(u)}
                  className="min-h-[36px] rounded-lg border border-red-200 dark:border-red-900/60 px-3 py-1 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 whitespace-nowrap"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="lg:col-span-5 space-y-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Your Account UID (share with another owner to receive vehicle access)
          </div>
          <div className="mt-2 flex items-center gap-2">
            <code className="flex-1 rounded-xl bg-slate-100 dark:bg-slate-950 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 truncate">
              {currentUid}
            </code>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(currentUid);
                setCopiedUid(true);
                setTimeout(() => setCopiedUid(false), 1800);
              }}
              className="min-h-[36px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
            >
              {copiedUid ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedUid ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>

        {isOwner && (
          <form
            onSubmit={(e) => void handleInvite(e)}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3.5"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#0F2557] dark:text-blue-400" />
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Authorize User for {vehicle.displayName}
              </h4>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                User Email *
              </label>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="manager@example.com"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                User Account UID (for immediate live access)
              </label>
              <input
                type="text"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="Paste user's UID"
                className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Role
                </label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'ADMIN' | 'VIEWER')}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-white"
                >
                  <option value="VIEWER">Viewer (Read-Only)</option>
                  <option value="ADMIN">Admin (Manage)</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[44px] rounded-xl bg-[#0F2557] text-sm font-semibold text-white hover:bg-[#193a82] disabled:opacity-60"
            >
              {saving ? 'Granting Access...' : 'Add Authorized User'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
