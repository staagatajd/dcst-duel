// Capture the server's remaining duration when the event arrives, not when a
// screen mounts. A delayed screen or a changed system clock cannot restart it.
export function captureMatchDeadline(endsAt: number, serverNow: number, receivedAt = performance.now()): number {
  return receivedAt + Math.max(0, endsAt - serverNow);
}

export function remainingMatchMs(deadline: number, now = performance.now()): number {
  return Math.max(0, deadline - now);
}
