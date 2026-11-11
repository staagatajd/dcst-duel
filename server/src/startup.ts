import type { Server } from "http";
import { describeError } from "./errors";

export function resolvePort(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 4000;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }
  return port;
}

interface StartupOptions {
  port: number;
  initialize: () => Promise<void>;
  maintain: () => Promise<void>;
  cleanup: () => Promise<void>;
  retryMs?: number;
  maintenanceMs?: number;
  cleanupMs?: number;
  logger?: Pick<Console, "log" | "error">;
}

export interface StartupState {
  isReady: () => boolean;
}

/** HTTP liveness is independent of DB recovery; gameplay requires readiness. */
export async function startBackend(server: Server, options: StartupOptions): Promise<StartupState> {
  const logger = options.logger ?? console;
  const retryMs = options.retryMs ?? 10_000;
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once("error", onError);
    server.listen(options.port, () => {
      server.off("error", onError);
      resolve();
    });
  });
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : options.port;
  logger.log(`Server listening on port ${port}`);

  let ready = false;
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const initialize = async () => {
    try {
      await options.initialize();
      if (stopped) return;
      ready = true;
      logger.log("Match cleanup and room recovery complete; matchmaking is ready");
    } catch (error) {
      if (stopped) return;
      logger.error(`Room initialization failed: ${describeError(error)}. HTTP remains available on port ${port}; matchmaking is unavailable. Retrying in ${retryMs}ms.`);
      retryTimer = setTimeout(() => { void initialize(); }, retryMs);
      retryTimer.unref();
    }
  };
  const periodic = (operation: () => Promise<void>, interval: number, label: string) => {
    let running = false;
    const timer = setInterval(async () => {
      if (stopped || !ready || running) return;
      running = true;
      try { await operation(); }
      catch (error) { logger.error(`${label}: ${describeError(error)}`); }
      finally { running = false; }
    }, interval);
    timer.unref();
    return timer;
  };
  const maintenance = periodic(options.maintain, options.maintenanceMs ?? 10_000, "Room maintenance failed");
  const cleanup = periodic(options.cleanup, options.cleanupMs ?? 10 * 60_000, "Match cleanup failed");
  server.once("close", () => {
    stopped = true;
    ready = false;
    clearTimeout(retryTimer);
    clearInterval(maintenance);
    clearInterval(cleanup);
  });
  void initialize();
  return { isReady: () => ready };
}
