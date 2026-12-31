/**
 * Neon pooler URL is correct for the running API.
 * Direct (non-pooler) URL is only for prisma migrate / db push from CLI.
 * node-pg often fails with channel_binding=require — strip it for runtime.
 */
export function resolveRuntimeDatabaseUrl(): string {
    const raw = (process.env.DATABASE_URL || "").trim();
    if (!raw) {
        throw new Error(
            "DATABASE_URL is not set. Add your Neon pooled connection string in Dokploy environment variables."
        );
    }

    try {
        const parsed = new URL(raw);
        parsed.searchParams.delete("channel_binding");
        if (!parsed.searchParams.has("sslmode")) {
            parsed.searchParams.set("sslmode", "require");
        }
        return parsed.toString();
    } catch {
        return raw
            .replace(/([?&])channel_binding=require(&)?/gi, (_, lead, amp) =>
                amp ? lead : ""
            )
            .replace(/[?&]$/, "");
    }
}