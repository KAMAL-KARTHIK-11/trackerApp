/**
 * Web Audio API + Vibration proximity/arrival/SOS alarm engine for Owner Mode.
 * Works 100% offline with zero external audio files.
 */

export type AlarmUrgency =
  | 'PROXIMITY'
  | 'ARRIVAL'
  | 'DEPARTURE'
  | 'SOS'
  | 'LOW_BATTERY'
  | 'CONNECTION_LOSS';

let audioCtx: AudioContext | null = null;
let alarmIntervalId: number | null = null;
let autoStopTimeoutId: number | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  return audioCtx;
}

/**
 * Call from any user gesture (tap/click) so mobile browsers allow automatic alarm playback.
 */
export function unlockAlarmAudio(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
  } catch {
    // Ignore autoplay unlock errors
  }
}

function playBeepSequence(urgency: AlarmUrgency): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;
    const notes =
      urgency === 'SOS'
        ? [
            { freq: 980, start: 0, dur: 0.18 },
            { freq: 720, start: 0.22, dur: 0.18 },
            { freq: 980, start: 0.44, dur: 0.18 },
            { freq: 720, start: 0.66, dur: 0.22 },
          ]
        : urgency === 'ARRIVAL'
          ? [
              { freq: 660, start: 0, dur: 0.18 },
              { freq: 880, start: 0.2, dur: 0.22 },
              { freq: 1046, start: 0.45, dur: 0.28 },
            ]
          : urgency === 'LOW_BATTERY' || urgency === 'CONNECTION_LOSS'
            ? [
                { freq: 587, start: 0, dur: 0.2 },
                { freq: 440, start: 0.24, dur: 0.26 },
              ]
            : [
                { freq: 784, start: 0, dur: 0.18 },
                { freq: 988, start: 0.22, dur: 0.24 },
                { freq: 784, start: 0.52, dur: 0.18 },
              ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = urgency === 'SOS' ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.28, now + note.start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);
    }
  } catch {
    // Ignore Web Audio errors on restricted devices
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      const pattern =
        urgency === 'SOS'
          ? [400, 120, 400, 120, 400]
          : urgency === 'ARRIVAL'
            ? [300, 140, 300, 140, 450]
            : urgency === 'LOW_BATTERY' || urgency === 'CONNECTION_LOSS'
              ? [220, 150, 220]
              : [250, 140, 250];
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore vibration errors
  }
}

export function stopOwnerAlarm(): void {
  if (alarmIntervalId !== null) {
    window.clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }
  if (autoStopTimeoutId !== null) {
    window.clearTimeout(autoStopTimeoutId);
    autoStopTimeoutId = null;
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(0);
    }
  } catch {
    // Ignore
  }
}

/**
 * Starts a repeating owner alarm chime + vibration pattern until dismissed or 30s timeout.
 */
export function startOwnerAlarm(urgency: AlarmUrgency = 'PROXIMITY'): void {
  stopOwnerAlarm();
  playBeepSequence(urgency);
  alarmIntervalId = window.setInterval(() => {
    playBeepSequence(urgency);
  }, urgency === 'SOS' ? 1800 : 2400);

  // Auto-stop after 30 seconds so it never rings endlessly unattended
  autoStopTimeoutId = window.setTimeout(() => {
    stopOwnerAlarm();
  }, 30_000);
}
