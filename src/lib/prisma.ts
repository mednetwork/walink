import { PrismaClient } from "@prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var __walinkPrismaClient: PrismaClient | undefined;
}

/**
 * Resolves the optimal database connection string.
 * On Hostinger Linux production servers, MySQL runs locally on 127.0.0.1:3306.
 * Attempting to connect to the external srvNNNN.hstgr.io domain from inside Hostinger
 * is rejected by Hostinger's server firewall. We automatically normalize it to 127.0.0.1.
 */
function getDatabaseUrl(): string | undefined {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) return undefined;

  let resolvedUrl = rawUrl;
  if (
    process.env.NODE_ENV === "production" &&
    process.platform === "linux" &&
    resolvedUrl.includes(".hstgr.io")
  ) {
    resolvedUrl = resolvedUrl.replace(/@srv\d+\.hstgr\.io:3306/, "@127.0.0.1:3306");
  }

  // Enforce safe Prisma connection pool bounds in production (prevents Hostinger MySQL pool exhaustion)
  if (process.env.NODE_ENV === "production") {
    try {
      const parsed = new URL(resolvedUrl);
      if (!parsed.searchParams.has("connection_limit")) {
        parsed.searchParams.set("connection_limit", "8");
      }
      if (!parsed.searchParams.has("pool_timeout")) {
        parsed.searchParams.set("pool_timeout", "15");
      }
      return parsed.toString();
    } catch {
      return resolvedUrl;
    }
  }

  return resolvedUrl;
}

const dbUrl = getDatabaseUrl();

export const prisma =
  globalThis.__walinkPrismaClient ??
  new PrismaClient({
    datasources: dbUrl ? { db: { url: dbUrl } } : undefined,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

// Persist singleton across hot reloads in dev AND across module chunks in production Node.js
globalThis.__walinkPrismaClient = prisma;

export default prisma;
