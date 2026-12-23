import test from 'node:test';
import assert from 'node:assert/strict';
import { createStartupGate, resolveListenConfig } from './startupGate';

test('resolveListenConfig parses CLI flags, env vars, and defaults accurately', () => {
  assert.deepEqual(resolveListenConfig(['--port', '3000', '--host', '0.0.0.0'], {}), {
    port: 3000,
    host: '0.0.0.0',
    isProduction: false,
    disableHmr: false,
  });

  assert.deepEqual(
    resolveListenConfig(['--port=4123'], {
      PORT: '3000',
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      DISABLE_HMR: 'true',
    }),
    {
      port: 4123,
      host: '127.0.0.1',
      isProduction: true,
      disableHmr: true,
    }
  );

  assert.equal(resolveListenConfig(['--port', 'invalid'], { PORT: '99999' }).port, 3000);
});

test('createStartupGate transitions cleanly from starting to ready and unblocks queued waiters', async () => {
  const gate = createStartupGate();
  assert.equal(gate.getPhase(), 'starting');
  assert.equal(gate.isReady(), false);
  assert.equal(gate.getHealthSnapshot().httpStatus, 200);
  assert.equal(gate.getHealthSnapshot().body.ready, false);

  let resolveBoot!: () => void;
  const bootPromise = new Promise<void>((resolve) => {
    resolveBoot = resolve;
  });
  gate.setBootstrapPromise(bootPromise);

  let waiterResolved = false;
  const waiting = gate.waitUntilReady().then(() => {
    waiterResolved = true;
  });
  assert.equal(waiterResolved, false);

  gate.markReady(true);
  resolveBoot();
  await waiting;

  assert.equal(waiterResolved, true);
  assert.equal(gate.isReady(), true);
  assert.deepEqual(gate.getHealthSnapshot(), {
    httpStatus: 200,
    body: {
      status: 'ok',
      service: 'FACEPOI CAMPUS API',
      ready: true,
      aiAvailable: true,
    },
  });
});

test('createStartupGate surfaces bootstrap failures cleanly to health and waiters', async () => {
  const gate = createStartupGate();
  const bootPromise = Promise.resolve().then(() => {
    gate.markFailed(new Error('boot crashed'));
  });
  gate.setBootstrapPromise(bootPromise);

  await assert.rejects(() => gate.waitUntilReady(), /boot crashed/);
  assert.equal(gate.getPhase(), 'failed');
  assert.equal(gate.getHealthSnapshot().httpStatus, 503);
  assert.equal(gate.getHealthSnapshot().body.status, 'error');
});
