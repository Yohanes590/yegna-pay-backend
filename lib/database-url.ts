/**
 * Neon / Supabase pooler URL is correct for the running API.
 * Direct (non-pooler) URL is only for prisma migrate / db push from CLI.
 * - Strips accidental surrounding quotes from env UIs.
 * - Percent-encodes special characters (like `/`, `@`, `:`) in DB passwords so
 *   `new URL()` and `@prisma/adapter-pg` do not fail with `ERR_INVALID_URL`.
 * - Strips `channel_binding=require` (often breaks `node-pg` on Neon).
 * - Adds `uselibpqcompat=true` for Supabase `sslmode=require` (`pg` v8.22+ treats
 *   bare `sslmode=require` as `verify-full`, triggering `SELF_SIGNED_CERT_IN_CHAIN`).
 */
function safeDecodeComponent(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function stripOuterQuotes(value: string): string {
    const trimmed = value.trim();
    if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
}

function parseDatabaseUrl(raw: string): URL | null {
    try {
        return new URL(raw);
    } catch {
        const match = raw.match(
            /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:@]+):(.+)@([^/@?#]+(?::\d+)?(?:\/[^?#@]*)?(?:\?[^#@]*)?(?:#[^@]*)?)$/
        );
        if (!match) return null;
        const [, scheme, rawUser, rawPassword, hostAndTail] = match;
        if (!scheme || !rawUser || rawPassword === undefined || !hostAndTail) return null;
        const encoded = `${scheme}${encodeURIComponent(safeDecodeComponent(rawUser))}:${encodeURIComponent(
            safeDecodeComponent(rawPassword)
        )}@${hostAndTail}`;
        try {
            return new URL(encoded);
        } catch {
            return null;
        }
    }
}

export function normalizeRuntimeDatabaseUrl(rawInput: string): string {
    const raw = stripOuterQuotes(rawInput);
    if (!raw) {
        throw new Error(
            "DATABASE_URL is not set. Add your pooled PostgreSQL connection string in Dokploy environment variables."
        );
    }

    const parsed = parseDatabaseUrl(raw);
    if (parsed) {
        parsed.searchParams.delete("channel_binding");
        if (!parsed.searchParams.has("sslmode")) {
            parsed.searchParams.set("sslmode", "require");
        }
        const host = parsed.hostname.toLowerCase();
        const isSupabase = host.endsWith(".supabase.com") || host.endsWith(".supabase.co");
        if (
            isSupabase &&
            parsed.searchParams.get("sslmode")?.toLowerCase() === "require" &&
            !parsed.searchParams.has("uselibpqcompat")
        ) {
            parsed.searchParams.set("uselibpqcompat", "true");
        }
        return parsed.toString();
    }

    return raw
        .replace(/([?&])channel_binding=require(&)?/gi, (_, lead, amp) =>
            amp ? lead : ""
        )
        .replace(/[?&]$/, "");
}

export function resolveRuntimeDatabaseUrl(): string {
    return normalizeRuntimeDatabaseUrl(process.env.DATABASE_URL || "");
}