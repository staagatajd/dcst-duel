import type { IncomingHttpHeaders } from "node:http";

export function resolveClientOrigins(value: string | undefined, production: boolean): string[] {
  const configured = (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  if (!configured.length) {
    if (production) throw new Error("CLIENT_ORIGINS must contain at least one origin in production");
    return ["http://localhost:3000"];
  }
  return [...new Set(configured.map((entry) => {
    try {
      const url = new URL(entry);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
          url.pathname === "/" && !url.search && !url.hash) return url.origin;
    } catch {
      // Use the same error for each invalid entry.
    }
    throw new Error("CLIENT_ORIGINS must be a comma-separated list of exact HTTP or HTTPS origins");
  }))];
}

export function allowsSocketOrigin(headers: IncomingHttpHeaders, origins: readonly string[]): boolean {
  if (typeof headers.origin === "string") return origins.includes(headers.origin);
  // Same-origin browser polling may omit Origin. WebSocket handshakes always need it.
  return headers.origin === undefined && headers.upgrade === undefined && headers["sec-fetch-site"] === "same-origin" &&
    origins.some((origin) => new URL(origin).host === headers.host);
}
