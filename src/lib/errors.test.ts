import assert from 'node:assert/strict';
import test from 'node:test';
import { getFriendlyErrorMessage } from './errors';

test('getFriendlyErrorMessage converts raw JSON PERMISSION_DENIED pairing error', () => {
  const raw = JSON.stringify({
    error: 'FirebaseError: Missing or insufficient permissions.',
    operationType: 'write',
    path: 'pairingCodes/ABC123',
  });
  const msg = getFriendlyErrorMessage(new Error(raw));
  assert.match(msg, /pairing/i);
  assert.doesNotMatch(msg, /\{|operationType/);
});

test('getFriendlyErrorMessage converts generic PERMISSION_DENIED JSON error', () => {
  const raw = JSON.stringify({
    error: 'Missing or insufficient permissions.',
    operationType: 'update',
    path: 'vehicles/v1',
  });
  const msg = getFriendlyErrorMessage(new Error(raw));
  assert.equal(
    msg,
    'You do not have permission to perform this action. Please verify your account sign-in and try again.'
  );
});

test('getFriendlyErrorMessage maps network, offline, quota, timeout, and auth errors', () => {
  assert.match(getFriendlyErrorMessage(new Error('Failed to get document because the client is offline.')), /network/i);
  assert.match(getFriendlyErrorMessage(new Error('Quota exceeded for free tier')), /quota/i);
  assert.match(getFriendlyErrorMessage(new Error('DEADLINE_EXCEEDED: timed out')), /timed out/i);
  assert.match(getFriendlyErrorMessage(new Error('auth/user-token-expired')), /session expired/i);
});

test('getFriendlyErrorMessage preserves short plain domain messages and hides large blobs', () => {
  assert.equal(
    getFriendlyErrorMessage(new Error('This pairing code has expired. Ask the owner to generate a new code.')),
    'This pairing code has expired. Ask the owner to generate a new code.'
  );
  assert.equal(
    getFriendlyErrorMessage(new Error('x'.repeat(260)), 'Fallback error.'),
    'Fallback error.'
  );
  assert.equal(getFriendlyErrorMessage(null, 'Fallback error.'), 'Fallback error.');
});
