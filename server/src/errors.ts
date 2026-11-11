/** Supabase errors are often plain objects rather than Error instances. */
export function describeError(error: unknown): string {
  if (error && typeof error === "object") {
    const fields = error as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
    const message = typeof fields.message === "string" ? fields.message : "Unknown error";
    return [message,
      typeof fields.code === "string" && `code=${fields.code}`,
      typeof fields.details === "string" && fields.details && `details=${fields.details}`,
      typeof fields.hint === "string" && fields.hint && `hint=${fields.hint}`,
    ].filter(Boolean).join("; ");
  }
  return String(error);
}
