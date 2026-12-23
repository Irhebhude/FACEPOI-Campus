import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFirestoreTransportSettings,
  FIRESTORE_LONG_POLLING_TIMEOUT_SECONDS,
  hasValidFirebaseConfig,
  isOfflineClientError,
} from './firestoreConfig';

test('buildFirestoreTransportSettings enables auto-detect long polling with short timeout', () => {
  const settings = buildFirestoreTransportSettings();
  assert.equal(settings.experimentalAutoDetectLongPolling, true);
  assert.equal('experimentalForceLongPolling' in settings, false);
  assert.equal(
    settings.experimentalLongPollingOptions?.timeoutSeconds,
    FIRESTORE_LONG_POLLING_TIMEOUT_SECONDS
  );
  assert.equal(settings.ignoreUndefinedProperties, true);
});

test('hasValidFirebaseConfig validates required Firebase identifiers and rejects placeholders', () => {
  assert.equal(
    hasValidFirebaseConfig({
      apiKey: 'AIzaSyTestKey',
      projectId: 'gen-lang-client-0845989462',
      appId: '1:123:web:abc',
      firestoreDatabaseId: 'ai-studio-f2539513-5e33-43c8-a955-7f6061646dc8',
    }),
    true
  );
  assert.equal(
    hasValidFirebaseConfig({
      apiKey: '',
      projectId: 'gen-lang-client-0845989462',
      appId: '1:123:web:abc',
      firestoreDatabaseId: 'db',
    }),
    false
  );
  assert.equal(
    hasValidFirebaseConfig({
      apiKey: 'k',
      projectId: 'remixed-project-id',
      appId: '1:123:web:abc',
      firestoreDatabaseId: 'db',
    }),
    false
  );
});

test('isOfflineClientError identifies Firestore offline and 10s backend timeout errors', () => {
  assert.equal(
    isOfflineClientError(new Error('Failed to get document because the client is offline.')),
    true
  );
  assert.equal(
    isOfflineClientError(
      new Error(
        'Could not reach Cloud Firestore backend. Backend didn\'t respond within 10 seconds.'
      )
    ),
    true
  );
  assert.equal(isOfflineClientError(new Error('permission-denied')), false);
});
