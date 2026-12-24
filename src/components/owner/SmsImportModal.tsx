import React, { useState } from 'react';
import { CheckCircle2, MessageSquareText, ShieldAlert, X } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { getFriendlyErrorMessage } from '../../lib/errors';
import { applySmsLocationToVehicle, createNotification } from '../../lib/firestoreService';
import {
  evaluateGeofence,
  formatDistance,
  haversineDistanceKm,
  parseAndValidateSmsPayload,
} from '../../lib/geo';
import {
  getGeofenceStates,
  getSeenSmsIds,
  markSmsIdSeen,
  saveGeofenceState,
} from '../../lib/offlineStore';
import type { Destination, Vehicle } from '../../types/tracker';

interface SmsImportModalProps {
  open: boolean;
  vehicles: Vehicle[];
  destinationsByVehicle: Record<string, Destination[]>;
  isOnline: boolean;
  onLocalVehicleLocationUpdate: (vehicleId: string, location: NonNullable<Vehicle['currentLocation']>) => void;
  onTriggerAlarm?: (alarm: {
    vehicleId: string;
    vehicleName: string;
    destinationName: string;
    type: 'PROXIMITY' | 'ARRIVAL' | 'DEPARTURE';
    message: string;
    distanceKm: number;
  }) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const SmsImportModal: React.FC<SmsImportModalProps> = ({
  open,
  vehicles,
  destinationsByVehicle,
  isOnline,
  onLocalVehicleLocationUpdate,
  onTriggerAlarm,
  onClose,
  onToast,
}) => {
  const [rawSms, setRawSms] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resultSummary, setResultSummary] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  useBodyScrollLock(open);

  if (!open) return null;

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResultSummary(null);

    const seenIds = getSeenSmsIds();
    const parsed = parseAndValidateSmsPayload(
      rawSms,
      vehicles.map((v) => v.id),
      seenIds
    );

    if (!parsed.valid || !parsed.vehicleId || !parsed.location || !parsed.messageId) {
      setError(parsed.error || 'Invalid SMS message.');
      return;
    }

    const vehicle = vehicles.find((v) => v.id === parsed.vehicleId);
    if (!vehicle) {
      setError('Vehicle record not found.');
      return;
    }

    setProcessing(true);
    try {
      markSmsIdSeen(parsed.messageId);
      onLocalVehicleLocationUpdate(vehicle.id, parsed.location);

      // Run offline-capable local Haversine geofence check immediately (zero Firebase dependency)
      const dests = destinationsByVehicle[vehicle.id] || [];
      const activeDest =
        dests.find((d) => d.id === vehicle.activeDestinationId || d.isActive) ?? null;

      let summary = `Validated SMS (${parsed.messageId}) for ${vehicle.displayName}: ${parsed.location.lat.toFixed(5)}, ${parsed.location.lng.toFixed(5)} (±${Math.round(parsed.location.accuracy)} m).`;

      if (activeDest) {
        const distKm = haversineDistanceKm(
          parsed.location.lat,
          parsed.location.lng,
          activeDest.lat,
          activeDest.lng
        );
        summary += ` Distance to ${activeDest.name}: ${formatDistance(distKm)}.`;

        const states = getGeofenceStates();
        const { nextState, events } = evaluateGeofence(
          vehicle,
          activeDest,
          parsed.location,
          states[vehicle.id]
        );
        saveGeofenceState(vehicle.id, nextState);

        for (const ev of events) {
          summary += ` Alert triggered: ${ev.message}`;
          onTriggerAlarm?.({
            vehicleId: vehicle.id,
            vehicleName: vehicle.displayName,
            destinationName: activeDest.name,
            type: ev.type,
            message: ev.message,
            distanceKm: ev.distanceKm,
          });
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(`NotePad — ${vehicle.displayName}`, {
              body: ev.message,
              icon: '/pwa-192x192.png',
            });
          }
          if (isOnline) {
            await createNotification({
              ownerId: vehicle.ownerId,
              vehicleId: vehicle.id,
              vehicleName: vehicle.displayName,
              destinationName: activeDest.name,
              type: ev.type,
              message: `${ev.message} (via Offline SMS)`,
              distanceKm: ev.distanceKm,
              channel: 'LOCAL',
              deliveryStatus: 'LOCAL_DISPLAYED',
            });
          }
        }
      }

      if (isOnline) {
        await applySmsLocationToVehicle(vehicle.id, parsed.location);
        await createNotification({
          ownerId: vehicle.ownerId,
          vehicleId: vehicle.id,
          vehicleName: vehicle.displayName,
          type: 'SMS_IMPORT',
          message: `Imported validated SMS coordinates (${parsed.messageId}) for ${vehicle.displayName}.`,
          channel: 'SMS',
          deliveryStatus: 'LOCAL_DISPLAYED',
        });
      }

      setResultSummary(summary);
      setRawSms('');
      onToast(`SMS location applied to ${vehicle.displayName}.`);
    } catch (err: unknown) {
      setError(getFriendlyErrorMessage(err, 'Unable to process SMS coordinates. Please try again.'));
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-safe overflow-y-auto modal-scroll"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xl max-h-[calc(100dvh-2rem-var(--app-safe-top)-var(--app-safe-bottom))] overflow-y-auto modal-scroll my-auto">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0F2557] text-white flex items-center justify-center shrink-0">
              <MessageSquareText className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Import Offline Location SMS
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Policy-compliant SMS parser. Works even when your phone has no internet connection.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close SMS import"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleImport(e)} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="sms-payload"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Paste SMS Message from Driver
            </label>
            <textarea
              id="sms-payload"
              rows={3}
              required
              value={rawSms}
              onChange={(e) => setRawSms(e.target.value)}
              placeholder="TRACK|veh_abc123|17.385044|78.486671|14|32|2026-12-09T10:30:00.000Z|MSG9K2L"
              className="mt-1.5 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 font-mono text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
            />
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              Validates vehicle ID authorization, WGS84 coordinates, timestamp integrity, and duplicate Message ID protection.
            </p>
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {resultSummary && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{resultSummary}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={processing}
              className="min-h-[44px] rounded-xl bg-[#0F2557] px-5 py-2 text-sm font-semibold text-white hover:bg-[#193a82] disabled:opacity-60"
            >
              {processing ? 'Validating...' : 'Validate & Apply Coordinates'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
