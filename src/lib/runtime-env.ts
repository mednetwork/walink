import fs from "fs";
import path from "path";

const RUNTIME_ENV_LOADED_SYM = Symbol.for("walink.runtime.env.loaded.v1");
const ENV_FILENAMES = [
  ".env.production.local",
  ".env.local",
  ".env.production",
  ".env",
] as const;
const MAX_PARENT_LEVELS = 5;

function parseEnvLineValue(rawPart: string): string {
  const trimmed = rawPart.trim();
  if (!trimmed) return "";

  const firstChar = trimmed[0];
  if (firstChar === '"' || firstChar === "'") {
    let endQuoteIdx = -1;
    for (let i = 1; i < trimmed.length; i += 1) {
      if (trimmed[i] === firstChar && trimmed[i - 1] !== "\\") {
        endQuoteIdx = i;
        break;
      }
    }
    const inner =
      endQuoteIdx > 0 ? trimmed.slice(1, endQuoteIdx) : trimmed.slice(1);
    const unescaped = inner.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    if (firstChar === '"') {
      const escapedDoubleQuote = String.fromCharCode(92, 34);
      const plainDoubleQuote = String.fromCharCode(34);
      return unescaped.split(escapedDoubleQuote).join(plainDoubleQuote);
    }
    return unescaped;
  }

  // Strip inline comment only when preceded by whitespace on unquoted values
  const commentMatch = trimmed.search(/\s+#/);
  const unquoted =
    commentMatch >= 0 ? trimmed.slice(0, commentMatch).trim() : trimmed;
  return unquoted.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
}

function parseEnvContent(content: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    if (line.startsWith("export ")) {
      line = line.slice(7).trimStart();
    }

    // Use indexOf so Base64 '=' / '==' padding and DSN query params stay intact
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) {
      continue;
    }

    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    parsed[key] = parseEnvLineValue(line.slice(eqIdx + 1));
  }

  return parsed;
}

function addUniqueDir(dirs: string[], seen: Set<string>, candidate: string): void {
  const resolved = path.resolve(candidate);
  if (!seen.has(resolved)) {
    seen.add(resolved);
    dirs.push(resolved);
  }
}

function collectCandidateDirs(startDir: string): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  let current = path.resolve(startDir);

  for (let depth = 0; depth <= MAX_PARENT_LEVELS; depth += 1) {
    addUniqueDir(dirs, seen, current);
    const siblingPublicHtml = path.join(current, "public_html");
    try {
      if (fs.existsSync(siblingPublicHtml)) {
        addUniqueDir(dirs, seen, siblingPublicHtml);
      }
    } catch {
      // ignore stat errors
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  return dirs;
}

/**
 * Lazily hydrates missing or empty server-only environment variables from ancestor
 * `.env` files on Node.js hosts where Next.js standalone subdomain processes omit
 * newly added environment variables. Never overwrites non-empty `process.env` keys
 * and never logs secret values.
 */
export function ensureRuntimeEnvLoaded(): void {
  if (typeof process === "undefined" || typeof process.cwd !== "function") {
    return;
  }

  const globalStore = globalThis as Record<symbol, boolean | undefined>;
  if (globalStore[RUNTIME_ENV_LOADED_SYM]) {
    return;
  }
  globalStore[RUNTIME_ENV_LOADED_SYM] = true;

  let loadedCount = 0;
  const candidateDirs = collectCandidateDirs(process.cwd());

  for (const dir of candidateDirs) {
    for (const filename of ENV_FILENAMES) {
      const envPath = path.join(dir, filename);
      try {
        if (!fs.existsSync(envPath)) {
          continue;
        }
        const raw = fs.readFileSync(envPath, "utf8");
        const entries = parseEnvContent(raw);
        for (const [key, value] of Object.entries(entries)) {
          const existing = process.env[key];
          if (!existing || !existing.trim()) {
            if (value) {
              process.env[key] = value;
              loadedCount += 1;
            }
          }
        }
      } catch {
        // Non-fatal: continue searching remaining candidate paths
      }
    }
  }

  if (loadedCount > 0) {
    console.log(`[RuntimeEnv] Hydrated ${loadedCount} missing server env key(s) from .env`);
  }
}
