import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { getFriendlyErrorMessage } from '../../lib/errors';
import type { Vehicle } from '../../types/tracker';

interface VehicleFormModalProps {
  open: boolean;
  editingVehicle: Vehicle | null;
  defaultOwnerPhone?: string;
  onClose: () => void;
  onSubmit: (data: {
    displayName: string;
    plateOrTag: string;
    driverName: string;
    driverPhone: string;
    ownerPhone: string;
    updateIntervalSec: number;
    smsIntervalMin: number;
  }) => Promise<void>;
}

const NAME_SUGGESTIONS = [
  'College Delivery',
  'Home Vehicle',
  'Office Van',
  'Hyderabad Delivery',
  'Warehouse Truck',
];

export const VehicleFormModal: React.FC<VehicleFormModalProps> = ({
  open,
  editingVehicle,
  defaultOwnerPhone = '',
  onClose,
  onSubmit,
}) => {
  const [displayName, setDisplayName] = useState('');
  const [plateOrTag, setPlateOrTag] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [updateIntervalSec, setUpdateIntervalSec] = useState(30);
  const [smsIntervalMin, setSmsIntervalMin] = useState(5);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    if (editingVehicle) {
      setDisplayName(editingVehicle.displayName);
      setPlateOrTag(editingVehicle.plateOrTag || '');
      setDriverName(editingVehicle.driverName || '');
      setDriverPhone(editingVehicle.driverPhone || '');
      setOwnerPhone(editingVehicle.ownerPhone || defaultOwnerPhone);
      setUpdateIntervalSec(editingVehicle.updateIntervalSec || 30);
      setSmsIntervalMin(editingVehicle.smsIntervalMin || 5);
    } else {
      setDisplayName('');
      setPlateOrTag('');
      setDriverName('');
      setDriverPhone('');
      setOwnerPhone(defaultOwnerPhone);
      setUpdateIntervalSec(30);
      setSmsIntervalMin(5);
    }
    setError(null);
  }, [open, editingVehicle, defaultOwnerPhone]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError('Please enter a custom vehicle name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        displayName: displayName.trim(),
        plateOrTag: plateOrTag.trim(),
        driverName: driverName.trim(),
        driverPhone: driverPhone.trim(),
        ownerPhone: ownerPhone.trim(),
        updateIntervalSec: Number(updateIntervalSec) || 30,
        smsIntervalMin: Number(smsIntervalMin) || 5,
      });
      onClose();
    } catch (err: unknown) {
      setError(getFriendlyErrorMessage(err, 'Unable to save vehicle. Please check your connection and try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-safe overflow-y-auto modal-scroll"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xl max-h-[calc(100dvh-2rem-var(--app-safe-top)-var(--app-safe-bottom))] overflow-y-auto modal-scroll my-auto">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {editingVehicle ? 'Edit & Rename Vehicle' : 'Add New Vehicle'}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {editingVehicle
                ? `Internal ID ${editingVehicle.id} stays unchanged so device pairing and trip history remain intact.`
                : 'Register a vehicle with any custom display name, then generate a pairing code for its driver.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/40 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="veh-name"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Custom Vehicle Name *
            </label>
            <input
              id="veh-name"
              type="text"
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. College Delivery, Office Van, Kamal's Bike"
              className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
            />
            {!editingVehicle && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {NAME_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setDisplayName(s)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="veh-plate"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Registration / Tag (optional)
              </label>
              <input
                id="veh-plate"
                type="text"
                maxLength={40}
                value={plateOrTag}
                onChange={(e) => setPlateOrTag(e.target.value)}
                placeholder="TS-09-EX-4421"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
              />
            </div>
            <div>
              <label
                htmlFor="veh-driver-name"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Assigned Driver Name
              </label>
              <input
                id="veh-driver-name"
                type="text"
                maxLength={80}
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder="Ravi Kumar"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="veh-driver-phone"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Driver Contact Phone
              </label>
              <input
                id="veh-driver-phone"
                type="tel"
                maxLength={32}
                value={driverPhone}
                onChange={(e) => setDriverPhone(e.target.value)}
                placeholder="+91 98765 00001"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
              />
            </div>
            <div>
              <label
                htmlFor="veh-owner-phone"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Owner SMS Number (Fallback Target)
              </label>
              <input
                id="veh-owner-phone"
                type="tel"
                maxLength={32}
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="veh-gps-int"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                GPS Upload Interval (seconds)
              </label>
              <input
                id="veh-gps-int"
                type="number"
                min={10}
                max={300}
                value={updateIntervalSec}
                onChange={(e) => setUpdateIntervalSec(Number(e.target.value))}
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 font-mono text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
              />
            </div>
            <div>
              <label
                htmlFor="veh-sms-int"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Offline SMS Interval (minutes)
              </label>
              <input
                id="veh-sms-int"
                type="number"
                min={1}
                max={60}
                value={smsIntervalMin}
                onChange={(e) => setSmsIntervalMin(Number(e.target.value))}
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 font-mono text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0F2557]"
              />
            </div>
          </div>

          <div className="pt-3 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] rounded-xl bg-[#0F2557] px-5 py-2 text-sm font-semibold text-white hover:bg-[#193a82] transition-colors disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingVehicle ? 'Save Changes' : 'Create Vehicle'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
