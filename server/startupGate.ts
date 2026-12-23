export interface ListenConfig {
  port: number;
  host: string;
  isProduction: boolean;
  disableHmr: boolean;
}

function readCliFlag(argv: string[], flagName: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === flagName && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith(`${flagName}=`)) {
      return arg.slice(flagName.length + 1);
    }
  }
  return undefined;
}

export function resolveListenConfig(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env
): ListenConfig {
  const cliPortRaw = readCliFlag(argv, '--port');
  const rawPort = cliPortRaw ?? env.PORT ?? '3000';
  const parsedPort = Number(rawPort);
  const port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 3000;

  const cliHost = readCliFlag(argv, '--host');
  const host = (cliHost || env.HOST || '0.0.0.0').trim() || '0.0.0.0';

  return {
    port,
    host,
    isProduction: env.NODE_ENV === 'production',
    disableHmr: env.DISABLE_HMR === 'true',
  };
}

export type StartupPhase = 'starting' | 'ready' | 'failed';

export interface StartupGate {
  getPhase: () => StartupPhase;
  isReady: () => boolean;
  setAiAvailable: (available: boolean) => void;
  setBootstrapPromise: (promise: Promise<void>) => void;
  markReady: (aiAvailable: boolean) => void;
  markFailed: (error: unknown) => void;
  waitUntilReady: () => Promise<void>;
  getHealthSnapshot: () => {
    httpStatus: number;
    body: {
      status: 'ok' | 'error';
      service: string;
      ready: boolean;
      aiAvailable: boolean;
    };
  };
}

export function createStartupGate(): StartupGate {
  let phase: StartupPhase = 'starting';
  let aiAvailable = false;
  let failureError: Error | null = null;
  let bootstrapPromise: Promise<void> | null = null;

  const readPhase = (): StartupPhase => phase;

  return {
    getPhase: readPhase,
    isReady: () => phase === 'ready',
    setAiAvailable: (available: boolean) => {
      aiAvailable = available;
    },
    setBootstrapPromise: (promise: Promise<void>) => {
      bootstrapPromise = promise;
    },
    markReady: (available: boolean) => {
      aiAvailable = available;
      phase = 'ready';
    },
    markFailed: (error: unknown) => {
      phase = 'failed';
      failureError = error instanceof Error ? error : new Error(String(error));
    },
    waitUntilReady: async () => {
      if (readPhase() === 'ready') return;
      if (readPhase() === 'failed') {
        throw failureError ?? new Error('Server initialization failed.');
      }
      if (!bootstrapPromise) {
        throw new Error('Server bootstrap has not started.');
      }
      await bootstrapPromise;
      if (readPhase() === 'failed') {
        throw failureError ?? new Error('Server initialization failed.');
      }
    },
    getHealthSnapshot: () => ({
      httpStatus: phase === 'failed' ? 503 : 200,
      body: {
        status: phase === 'failed' ? 'error' : 'ok',
        service: 'FACEPOI CAMPUS API',
        ready: phase === 'ready',
        aiAvailable,
      },
    }),
  };
}
