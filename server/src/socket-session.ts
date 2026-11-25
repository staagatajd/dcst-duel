import type { Socket } from "socket.io";

const RECHECK_MS = 2 * 60_000;

export function readSocketSession(token: string): { expiresAt: number } | undefined {
  try {
    const { exp, session_id } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    if (!Number.isSafeInteger(exp) || !Number.isSafeInteger(exp * 1000) ||
        typeof session_id !== "string" || !session_id) return;
    const expiresAt = exp * 1000;
    if (expiresAt > Date.now()) return { expiresAt };
  } catch {
    // Malformed claims cannot authorize a socket.
  }
}

export function watchSocketSession(socket: Socket, expiresAt: number, isRevoked: () => Promise<boolean>): void {
  let expiry: ReturnType<typeof setTimeout>;
  let checking = false;
  const closeIfExpired = () => {
    if (Date.now() < expiresAt) return false;
    socket.conn.close();
    return true;
  };
  const scheduleExpiry = () => {
    if (closeIfExpired()) return;
    expiry = setTimeout(scheduleExpiry, Math.min(expiresAt - Date.now(), 2_147_483_647));
    expiry.unref();
  };
  const recheck = setInterval(async () => {
    if (checking || closeIfExpired()) return;
    checking = true;
    try {
      if (await isRevoked() && socket.connected) socket.conn.close();
    } catch {
      // A transient Auth outage does not extend the verified token's lifetime.
    } finally {
      checking = false;
    }
  }, RECHECK_MS);
  recheck.unref();
  socket.once("disconnect", () => {
    clearTimeout(expiry);
    clearInterval(recheck);
  });
  socket.use((_packet, next) => {
    if (!closeIfExpired()) next();
  });
  scheduleExpiry();
}
