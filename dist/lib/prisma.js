import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import pg from "pg";
import { resolveRuntimeDatabaseUrl } from "./database-url.js";
const connectionString = resolveRuntimeDatabaseUrl();
try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const provider = host.includes("supabase")
        ? "supabase"
        : host.includes("neon.tech")
            ? "neon"
            : "postgres";
    console.info("[prisma] pool initialized", {
        provider,
        poolerPort: parsed.port || "5432",
        sslmode: parsed.searchParams.get("sslmode") || "unset",
        uselibpqcompat: parsed.searchParams.get("uselibpqcompat") === "true",
        pgbouncer: parsed.searchParams.get("pgbouncer") === "true",
    });
}
catch {
    console.warn("[prisma] pool initialized with unparsed DATABASE_URL format");
}
const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || "20"),
    idleTimeoutMillis: Number(process.env.PG_POOL_IDLE_MS || "30000"),
    connectionTimeoutMillis: Number(process.env.PG_POOL_CONNECT_MS || "10000"),
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });
export { prisma };
//# sourceMappingURL=prisma.js.map