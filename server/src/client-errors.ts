// Public strings only: this module is also imported by the browser.
export const GENERIC_CLIENT_ERROR = "Something went wrong. Please try again.";

export const CLIENT_ERROR_MESSAGES = [
  "Unauthorized",
  "Origin not allowed",
  "Already connected in another tab",
  "Matchmaking is recovering. Please try again shortly.",
  "Invalid room settings",
  "Invalid room visibility",
  "Invalid room code",
  "You are already in a room",
  "You already have an open room. Leave it first.",
  "You are already in a match. Leave it first.",
  "You are not in a room",
  "The arena is full. Try again later.",
  "Room not available",
  "Room is no longer available",
  "Room is full or no longer available",
  "The match is still finishing",
  "Too many attempts. Wait a minute.",
  "Room expired",
  "Host left",
  "Could not create room",
  "Could not set room expiry. Please retry.",
  "Could not leave room. Please retry.",
  "Could not update room availability",
  "Could not reopen room. Retrying…",
  "Room discovery is temporarily unavailable. Retrying…",
  "Only the host can start the match",
  "Waiting for an opponent",
  "Waiting for both players to reconnect",
  "The match already started",
  "Both players must agree to a rematch",
  "No problems available",
  "No different problem available. Add another problem before starting a rematch.",
  "Could not start the match",
  "Rematch is not available",
  "Could not finish the match. Retrying...",
  "Invalid submission",
  "No match is running",
  "This submission belongs to a different round.",
  "Time is up",
  "Your last submission is still being judged",
  "Please wait a few seconds",
  "Submission limit reached",
  "Could not judge your code",
  "The judge is busy. Try again in a few seconds.",
  "The judge is unavailable. Try again.",
  "Could not save your submission. Try again.",
  GENERIC_CLIENT_ERROR,
] as const;

const knownMessages = new Set<string>(CLIENT_ERROR_MESSAGES);

/** Exact matches only; raw errors and extra details must never reach the UI. */
export function clientErrorMessage(error: unknown): string {
  const message = typeof error === "string" ? error
    : error && typeof error === "object" ? (error as { message?: unknown }).message
    : undefined;
  return typeof message === "string" && knownMessages.has(message)
    ? message : GENERIC_CLIENT_ERROR;
}
