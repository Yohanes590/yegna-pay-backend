import "dotenv/config";
import dns from "node:dns";

dns.setDefaultResultOrder("ipv4first");

const PORT = Number(process.env.PORT) || 4000;
const HOST = (process.env.HOST || "0.0.0.0").trim() || "0.0.0.0";

async function bootstrap() {
    console.log(
        `[boot] starting node=${process.version} PORT=${PORT} HOST=${HOST} cwd=${process.cwd()}`
    );
    try {
        const { runStartupSqlMigrations } = await import("./lib/run-startup-sql-migrations.js");
        await runStartupSqlMigrations();

        const { default: app } = await import("./app.js");
        const { startWebhookOutboxWorker } = await import("./service/webhook-outbox.js");
        const { createServer } = await import("node:http");
        const { attachHealthSocket, attachDashboardSocket } = await import("./lib/health-socket.js");

        const server = createServer(app);
        attachHealthSocket(server);
        attachDashboardSocket(server);

        server.listen(PORT, HOST, () => {
            console.log(
                `[boot] listening on http://${HOST}:${PORT} (NODE_ENV=${process.env.NODE_ENV || "development"}) — map Dokploy/Traefik to this port`
            );

            if (!process.env.DATABASE_URL?.trim()) {
                console.error("[boot] WARNING: DATABASE_URL is not set.");
            }

            if (process.env.WEBHOOK_OUTBOX_WORKER !== "false") {
                startWebhookOutboxWorker();
            }
        });

        server.on("error", (err: NodeJS.ErrnoException) => {
            console.error("[boot] listen failed:", err.code || err.message);
            process.exit(1);
        });
    } catch (err) {
        console.error("[boot] fatal startup error:", err);
        process.exit(1);
    }
}

bootstrap();