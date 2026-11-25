import type { IncomingHttpHeaders } from "node:http";
import { isIP } from "node:net";

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 120;
const MAX_PEERS = 4096;

export function resolveClientIp(
  handshake: { address: string; headers: IncomingHttpHeaders },
  trustProxy: string | undefined,
): string {
  if (trustProxy !== "1" && trustProxy !== "true") return handshake.address;

  const forwardedFor = handshake.headers["x-forwarded-for"];
  const header = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;
  const firstAddress = header?.split(",", 1)[0].trim();
  return firstAddress && isIP(firstAddress) ? firstAddress : handshake.address;
}

export function createConnectionLimiter() {
  const peers = new Map<string, { until: number; attempts: number }>();
  let nextSweep = 0;

  return (address: string, now = Date.now()): boolean => {
    if (now >= nextSweep) {
      for (const [peer, entry] of peers) {
        if (entry.until <= now) peers.delete(peer);
      }
      nextSweep = now + WINDOW_MS;
    }
    const peer = address.replace(/^::ffff:/, "");
    let entry = peers.get(peer);
    if (!entry || entry.until <= now) {
      if (!entry && peers.size >= MAX_PEERS) return false;
      entry = { until: now + WINDOW_MS, attempts: 0 };
      peers.set(peer, entry);
    }
    if (entry.attempts >= MAX_ATTEMPTS) return false;
    entry.attempts++;
    return true;
  };
}
