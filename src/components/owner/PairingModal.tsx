import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Ban, Check, Copy, Link2, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { getFriendlyErrorMessage } from '../../lib/errors';
import { createPairingCode, revokePairingCode } from '../../lib/firestoreService';
import type { PairingCode, Vehicle } from '../../types/tracker';

interface PairingModalProps {
  vehicle: Vehicle | null;
  ownerName: string;
  ownerPhone?: string;
  onClose: () => void;
  onRevoke?: (vehicle: Vehicle) => void;
}

const EXPIRY_OPTIONS = [5, 15, 30, 60] as const;

export const PairingModal: React.FC<PairingModalProps> = ({
  vehicle,
  ownerName,
  ownerPhone,
  onClose,
  onRevoke,
}) => {
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [expiryMinutes, setExpiryMinutes] = useState<number>(15);
  const [loading, setLoading] = useState(false);
  const [revokingCode, setRevokingCode] = useState(false);
  const [codeRevoked, setCodeRevoked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [remainingSec, setRemainingSec] = useState(0);

  useBodyScrollLock(Boolean(vehicle));

  const generate = async (mins = expiryMinutes) => {
    if (!vehicle) return;
    setLoading(true);
    setError(null);
    setCodeRevoked(false);
    try {
      const result = await createPairingCode({
        vehicle,
        ownerName,
        ownerPhone,
        expiryMinutes: mins,
      });
      setPairing(result);
      setRemainingSec(Math.max(0, Math.floor((result.expiresAt - Date.now()) / 1000)));
    } catch (err: unknown) {
      setError(getFriendlyErrorMessage(err, 'Unable to generate a pairing code. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeUnusedCode = async () => {
    if (!pairing || revokingCode || codeRevoked) return;
    setRevokingCode(true);
    setError(null);
    try {
      await revokePairingCode(pairing.id);
      setCodeRevoked(true);
      setRemainingSec(0);
    } catch (err: unknown) {
      setError(getFriendlyErrorMessage(err, 'Unable to revoke this pairing code. Please try again.'));
    } finally {
      setRevokingCode(false);
    }
  };

  useEffect(() => {
    if (vehicle) {
      void generate(expiryMinutes);
    } else {
      setPairing(null);
      setCodeRevoked(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle?.id]);

  useEffect(() => {
    if (!pairing || codeRevoked) return;
    const timer = window.setInterval(() => {
      setRemainingSec(Math.max(0, Math.floor((pairing.expiresAt - Date.now()) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pairing, codeRevoked]);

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-safe overflow-y-auto modal-scroll"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xl max-h-[calc(100dvh-2rem-var(--app-safe-top)-var(--app-safe-bottom))] overflow-y-auto modal-scroll my-auto">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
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
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            aria-label="Close pairing dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Expiration Duration Selector */}
        <div className="mt-4 flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Code Expiration:
          </span>
          <div className="flex items-center gap-1.5">
            {EXPIRY_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                disabled={loading}
                onClick={() => {
                  setExpiryMinutes(opt);
                  void generate(opt);
                }}
                className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                  expiryMinutes === opt
                    ? 'bg-[#0F2557] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {opt} min
              </button>
            ))}
          </div>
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
                className="shrink-0 min-h-[36px] rounded-lg border border-red-300 dark:border-red-800 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/60 whitespace-nowrap"
              >
                Unpair Driver
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/40 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading || !pairing ? (
          <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            Generating secure pairing code...
          </div>
        ) : (
          <div className="mt-5 flex flex-col items-center">
            <div
              className={`p-4 bg-white rounded-2xl border border-slate-200 shadow-xs transition-opacity ${
                codeRevoked || remainingSec === 0 ? 'opacity-40 grayscale' : ''
              }`}
            >
              <QRCodeSVG value={pairUrl} size={172} level="M" />
            </div>

            <div className="mt-4 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400">Pairing Code</div>
              <div
                className={`mt-1 font-mono text-2xl font-bold tracking-widest tabular-nums ${
                  codeRevoked
                    ? 'line-through text-red-600 dark:text-red-400'
                    : 'text-[#0F2557] dark:text-white'
                }`}
              >
                {pairing.code}
              </div>
              <div className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {codeRevoked
                  ? 'Code revoked — generate a new code below'
                  : remainingSec > 0
                    ? `Expires in ${mins}:${secs.toString().padStart(2, '0')}`
                    : 'Code expired — regenerate below'}
              </div>
            </div>

            <div className="mt-4 w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={codeRevoked || remainingSec === 0}
                onClick={() => void copyText(pairing.code, 'code')}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2557] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#193a82] transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {copiedCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copiedCode ? 'Code Copied' : 'Copy Pairing Code'}
              </button>
              <button
                type="button"
                disabled={codeRevoked || remainingSec === 0}
                onClick={() => void copyText(pairUrl, 'link')}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {copiedLink ? <Check className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
                {copiedLink ? 'Invite Link Copied' : 'Copy Driver Link'}
              </button>
            </div>

            <div className="mt-4 w-full rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-900 dark:text-white">
                Driver Pairing Instructions
              </div>
              <p>1. Open NotePad on the driver&apos;s phone and select Driver Mode.</p>
              <p>2. Enter <strong>{pairing.code}</strong> or open the invite link.</p>
              <p>3. Driver reviews consent disclosure, taps Authorize &amp; Pair, and grants Location permission.</p>
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void generate(expiryMinutes)}
              disabled={loading || revokingCode}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              New Code
            </button>
            {pairing && !codeRevoked && remainingSec > 0 && (
              <button
                type="button"
                onClick={() => void handleRevokeUnusedCode()}
                disabled={revokingCode || loading}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900 px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap disabled:opacity-50"
              >
                <Ban className="w-3.5 h-3.5" />
                {revokingCode ? 'Revoking...' : 'Revoke Code'}
              </button>
            )}
          </div>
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
