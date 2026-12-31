import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import pg from "pg";
import { resolveRuntimeDatabaseUrl } from "./database-url.js";
const connectionString = resolveRuntimeDatabaseUrl();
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