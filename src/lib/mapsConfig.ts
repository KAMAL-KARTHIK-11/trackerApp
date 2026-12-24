const PLACEHOLDER_KEYS = new Set([
  'YOUR_GOOGLE_MAPS_API_KEY',
  'MY_GOOGLE_MAPS_API_KEY',
  'REPLACE_ME',
]);

export function resolveGoogleMapsApiKey(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().replace(/^['"]|['"]$/g, '');
  if (!trimmed || PLACEHOLDER_KEYS.has(trimmed.toUpperCase())) {
    return undefined;
  }
  return trimmed;
}

const rawEnvKey =
  typeof import.meta !== 'undefined' && import.meta.env
    ? (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)
    : undefined;

export const GOOGLE_MAPS_API_KEY: string | undefined = resolveGoogleMapsApiKey(rawEnvKey);

export const GOOGLE_MAPS_KEY_MISSING_MESSAGE =
  'Google Maps API key (VITE_GOOGLE_MAPS_API_KEY) is not configured for this build. Set VITE_GOOGLE_MAPS_API_KEY in your environment (or GitHub Actions secrets for APK builds) and rebuild.';
