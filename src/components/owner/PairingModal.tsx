import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Link2, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { createPairingCode } from '../../lib/firestoreService';
import type { PairingCode, Vehicle } from '../../types/tracker';

interface PairingModalProps {
  vehicle: Vehicle | null;
  ownerName: string;
  ownerPhone?: string;
  onClose: () => void;
  onRevoke?: (vehicle: Vehicle) => void;
}

export const PairingModal: React.FC<PairingModalProps> = ({
  vehicle,
  ownerName,
  ownerPhone,
  onClose,
  onRevoke,
}) => {
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [remainingSec, setRemainingSec] = useState(0);

  const generate = async () => {
    if (!vehicle) return;
    setLoading(true);
    setError(null);
    try {
      const result = await createPairingCode({
        vehicle,
        ownerName,
        ownerPhone,
      });
      setPairing(result);
      setRemainingSec(Math.max(0, Math.floor((result.expiresAt - Date.now()) / 1000)));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to generate pairing code.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (vehicle) {
      void generate();
    } else {
      setPairing(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle?.id]);

  useEffect(() => {
    if (!pairing) return;
    const timer = window.setInterval(() => {
      setRemainingSec(Math.max(0, Math.floor((pairing.expiresAt - Date.now()) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pairing]);

  if (!vehicle) return null;

  const pairUrl = pairing
    ? `${window.location.origin}/?mode=driver&pair=${encodeURIComponent(pairing.code)}`
    : '';

  const copyText = async (text: string, which: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'code') {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 2000);
      } else {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2000);
      }
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-safe overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl max-h-[calc(100dvh-2rem-var(--app-safe-top)-var(--app-safe-bottom))] overflow-y-auto my-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Secure Driver Pairing — {vehicle.displayName}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Single-use, time-limited pairing code. The driver must sign in on their phone and explicitly consent before sharing GPS.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close pairing dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {vehicle.pairingStatus === 'PAIRED' && (
          <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-3.5 flex items-center justify-between gap-3">
            <div className="text-xs text-amber-900 dark:text-amber-200">
              Currently paired with <strong>{vehicle.driverName || 'Driver device'}</strong>. Generating and redeeming a new code replaces the existing pairing.
            </div>
            {onRevoke && (
              <button
                type="button"
                onClick={() => onRevoke(vehicle)}
                className="shrink-0 rounded-lg border border-red-300 dark:border-red-800 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/60 whitespace-nowrap"
              >
                Revoke
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/40 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {loading || !pairing ? (
          <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            Generating secure pairing code...
          </div>
        ) : (
          <div className="mt-6 flex flex-col items-center">
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
              <QRCodeSVG value={pairUrl} size={184} level="M" />
            </div>

            <div className="mt-5 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400">Pairing Code</div>
              <div className="mt-1 font-mono text-2xl font-bold tracking-widest text-[#0F2557] dark:text-white tabular-nums">
                {pairing.code}
              </div>
              <div className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {remainingSec > 0
                  ? `Expires in ${mins}:${secs.toString().padStart(2, '0')}`
                  : 'Code expired — regenerate below'}
              </div>
            </div>

            <div className="mt-5 w-full grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => void copyText(pairing.code, 'code')}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2557] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#193a82] transition-colors whitespace-nowrap"
              >
                {copiedCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copiedCode ? 'Code Copied' : 'Copy Pairing Code'}
              </button>
              <button
                type="button"
                onClick={() => void copyText(pairUrl, 'link')}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                {copiedLink ? <Check className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
                {copiedLink ? 'Invite Link Copied' : 'Copy Driver Link'}
              </button>
            </div>

            <div className="mt-5 w-full rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-white">
                Driver Pairing Instructions
              </div>
              <p>1. Open NotePad on the driver&apos;s phone and select Driver Mode.</p>
              <p>2. Scan the QR code above or enter <strong>{pairing.code}</strong>.</p>
              <p>3. Driver reviews one-way sharing disclosure and grants Location permission.</p>
            </div>
          </div>
        )}

        <div className="mt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => void generate()}
            disabled={loading}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            New Code
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl bg-slate-900 dark:bg-white px-5 py-2 text-xs font-semibold text-white dark:text-slate-900 whitespace-nowrap"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
