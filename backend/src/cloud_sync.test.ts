import test from 'node:test';
import assert from 'node:assert/strict';
import { db, seedDemoData } from './store.js';
import { getCloudSyncStatus, pullLiveCloudData } from './cloudSync.js';

test('cloudSync: diagnosis, status and live pull capabilities', async () => {
  seedDemoData();

  // Test status reporting
  const initialStatus = getCloudSyncStatus();
  assert.equal(typeof initialStatus.cloud_backend_url, 'string');
  assert.equal(typeof initialStatus.total_local_complaints, 'number');

  // Verify that pullLiveCloudData completes and returns an object
  // In test environment, it returns cached status without making live network calls
  const res = await pullLiveCloudData();
  assert.equal(typeof res.success, 'boolean');
});
