import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "./prisma.js";
/** Ordered DDL patches (idempotent — safe on every boot). */
const SQL_MIGRATION_FILES = ["add_project_payment_fields.sql", "add_project_receiver_accounts.sql"];
function resolveSqlMigrationsDir() {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
        path.join(process.cwd(), "prisma", "sql"),
        path.join(moduleDir, "..", "prisma", "sql"),
        path.join(moduleDir, "..", "..", "prisma", "sql"),
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate))
            return candidate;
    }
    return null;
}
function statementsFromSqlFile(contents) {
    const withoutComments = contents.replace(/^\s*--.*$/gm, "");
    return withoutComments
        .split(";")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
}
export async function runStartupSqlMigrations() {
    if (process.env.RUN_STARTUP_SQL_MIGRATIONS === "false") {
        console.log("[boot] startup SQL migrations disabled (RUN_STARTUP_SQL_MIGRATIONS=false)");
        return;
    }
    if (!process.env.DATABASE_URL?.trim()) {
        console.warn("[boot] skipping startup SQL migrations: DATABASE_URL is not set");
        return;
    }
    const dir = resolveSqlMigrationsDir();
    if (!dir) {
        console.warn("[boot] skipping startup SQL migrations: prisma/sql directory not found");
        return;
    }
    for (const fileName of SQL_MIGRATION_FILES) {
        const filePath = path.join(dir, fileName);
        if (!existsSync(filePath)) {
            console.warn(`[boot] startup SQL migration missing, skipped: ${fileName}`);
            continue;
        }
        const sql = readFileSync(filePath, "utf8");
        const statements = statementsFromSqlFile(sql);
        for (const statement of statements) {
            await prisma.$executeRawUnsafe(statement);
        }
        console.log(`[boot] startup SQL migration applied: ${fileName}`);
    }
}
//# sourceMappingURL=run-startup-sql-migrations.js.map