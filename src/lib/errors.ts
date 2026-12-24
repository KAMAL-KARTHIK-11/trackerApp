/**
 * Converts internal/raw Firestore, Auth, and Geolocation errors into
 * concise, user-friendly messages while keeping full diagnostics in console logs.
 */
export function getFriendlyErrorMessage(
  err: unknown,
  fallback = 'Something went wrong. Please try again.'
): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (!raw) return fallback;

  let extracted = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; operationType?: unknown; path?: unknown };
    if (parsed && typeof parsed.error === 'string') {
      extracted = parsed.error;
    }
  } catch {
    // Not a JSON-wrapped Firestore error
  }

  const lower = extracted.toLowerCase();

  if (lower.includes('quota')) {
    return 'Daily database quota reached. Please try again after the quota resets.';
  }

  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('permission_denied')
  ) {
    if (lower.includes('pairing') || raw.includes('pairingCodes')) {
      return 'Unable to complete vehicle pairing. Verify the code is valid, unused, and unexpired, then try again.';
    }
    return 'You do not have permission to perform this action. Please verify your account sign-in and try again.';
  }

  if (
    lower.includes('client is offline') ||
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('failed to fetch')
  ) {
    return 'Network connection error. Please check your internet connection and try again.';
  }

  if (lower.includes('unauthenticated') || lower.includes('auth/user-token-expired')) {
    return 'Your sign-in session expired. Please sign in again and retry.';
  }

  if (lower.includes('deadline-exceeded') || lower.includes('timed out') || lower.includes('timeout')) {
    return 'The request timed out. Please check your connection and try again.';
  }

  if (lower.includes('already-exists')) {
    return 'This record already exists. Please refresh and try again.';
  }

  // Never dump raw JSON blobs or verbose stack traces to end users
  if (raw.trim().startsWith('{') || raw.length > 220) {
    return fallback;
  }

  return extracted;
}
