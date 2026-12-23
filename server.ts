import dotenv from 'dotenv';
import express from 'express';
import http from 'node:http';
import { createStartupGate, resolveListenConfig } from './server/startupGate.ts';
import type { ConfiguredBackend } from './server/appServer.ts';

dotenv.config();

const config = resolveListenConfig(process.argv.slice(2), process.env);
const gate = createStartupGate();

const app = express();
app.disable('x-powered-by');

// Immediately answer health checks as soon as TCP port binds so control-plane readiness passes in < 500ms.
app.get('/api/health', (_req, res) => {
  const snap = gate.getHealthSnapshot();
  res.status(snap.httpStatus).json(snap.body);
});

let backend: ConfiguredBackend | null = null;
let viteServer: { middlewares: express.RequestHandler; close: () => Promise<void> } | null = null;

// Hold non-health requests briefly until backend routes and Vite SPA middleware finish asynchronous initialization.
app.use((_req, _res, next) => {
  if (gate.isReady()) {
    return next();
  }
  gate.waitUntilReady().then(() => next(), next);
});

app.use((req, res, next) => {
  if (!backend) {
    return res.status(503).json({
      ok: false,
      error: 'FACEPOI CAMPUS server is still initializing.',
    });
  }
  return backend.app(req, res, next);
});

app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(`[Startup Error] ${req.method} ${req.originalUrl}:`, err);
  if (res.headersSent) return;
  res.status(503).json({
    ok: false,
    error: err instanceof Error ? err.message : 'Server initialization failed.',
  });
});

const httpServer = http.createServer(app);
httpServer.keepAliveTimeout = 65_000;
httpServer.headersTimeout = 66_000;
httpServer.maxConnections = 25_000;

httpServer.on('upgrade', (req, socket, head) => {
  const handle = () => {
    if (!backend || !backend.realtimeGateway.handleUpgrade(req, socket, head)) {
      socket.destroy();
    }
  };
  if (gate.isReady()) {
    handle();
    return;
  }
  gate.waitUntilReady().then(handle, () => {
    socket.destroy();
  });
});

let resolveBootstrap!: () => void;
let rejectBootstrap!: (err: unknown) => void;
const bootstrapPromise = new Promise<void>((resolve, reject) => {
  resolveBootstrap = resolve;
  rejectBootstrap = reject;
});
// Prevent unhandled rejection warning if shutdown occurs before any waiter attaches.
bootstrapPromise.catch(() => {});

gate.setBootstrapPromise(bootstrapPromise);

async function initializeBackendAndVite(): Promise<void> {
  try {
    const [{ createConfiguredBackend }, viteMod] = await Promise.all([
      import('./server/appServer.ts'),
      !config.isProduction ? import('vite') : Promise.resolve(null),
    ]);

    if (viteMod) {
      viteServer = await viteMod.createServer({
        server: {
          middlewareMode: true,
          hmr: config.disableHmr ? false : { server: httpServer },
        },
        appType: 'spa',
      });
    }

    backend = await createConfiguredBackend({
      port: config.port,
      isProduction: config.isProduction,
      viteMiddlewares: viteServer?.middlewares,
    });

    gate.markReady(backend.isAiAvailable());
    backend.startBackgroundTasks(httpServer);
    resolveBootstrap();
  } catch (err) {
    gate.markFailed(err);
    console.error('Fatal server initialization error:', err);
    rejectBootstrap(err);
    process.exit(1);
  }
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down FACEPOI CAMPUS server...`);
  const forceExitTimer = setTimeout(() => process.exit(0), 2000);
  forceExitTimer.unref();

  try {
    backend?.stopBackgroundTasks();
    await Promise.allSettled([
      new Promise<void>((resolve) => httpServer.close(() => resolve())),
      viteServer ? viteServer.close() : Promise.resolve(),
    ]);
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

httpServer.on('error', (err) => {
  console.error('HTTP server bind error:', err);
  process.exit(1);
});

httpServer.listen(config.port, config.host, () => {
  console.log(`FACEPOI CAMPUS server listening on http://${config.host}:${config.port}`);
  // Yield one tick so port 3000 accepts /api/health immediately before heavy ESM compilation starts.
  setTimeout(() => {
    void initializeBackendAndVite();
  }, 20);
});
