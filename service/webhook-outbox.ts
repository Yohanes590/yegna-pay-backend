import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { SendWebHook } from "./webhook-sender.js";

const MAX_ATTEMPTS = 8;
const BATCH_SIZE = 20;

const BACKOFF_MINUTES = [1, 2, 5, 15, 30, 60, 180, 360];

function nextRetryAt(attemptCount: number): Date {
    const index = Math.min(Math.max(attemptCount, 1), BACKOFF_MINUTES.length) - 1;
    const minutes = BACKOFF_MINUTES[index] ?? 360;
    return new Date(Date.now() + minutes * 60 * 1000);
}

export async function enqueueWebhook(
    projectId: string,
    targetUrl: string,
    payload: Record<string, unknown>
) {
    await prisma.webhookOutbox.create({
        data: {
            project_id: projectId,
            target_url: targetUrl,
            payload: payload as Prisma.InputJsonValue,
            status: "pending",
            next_retry_at: new Date(),
        },
    });
}

function isMissingWebhookTableError(err: unknown): boolean {
    if (err && typeof err === "object" && "code" in err) {
        const code = String((err as { code?: string }).code);
        if (code === "P2021") return true;
    }
    const message = err instanceof Error ? err.message : String(err);
    return /webhookoutbox|does not exist/i.test(message);
}

export async function processWebhookOutboxBatch() {
    const now = new Date();
    let pending;
    try {
        pending = await prisma.webhookOutbox.findMany({
        where: {
            status: { in: ["pending", "failed"] },
            attempt_count: { lt: MAX_ATTEMPTS },
            next_retry_at: { lte: now },
        },
        orderBy: { next_retry_at: "asc" },
        take: BATCH_SIZE,
        });
    } catch (err) {
        if (isMissingWebhookTableError(err)) {
            console.warn("[WebhookOutbox] table missing — run prisma db push; worker idle.");
            return;
        }
        throw err;
    }

    for (const row of pending) {
        await prisma.webhookOutbox.update({
            where: { id: row.id },
            data: { status: "processing" },
        });

        const result = await SendWebHook(row.target_url, row.payload);

        if (result.success) {
            await prisma.webhookOutbox.update({
                where: { id: row.id },
                data: {
                    status: "delivered",
                    last_error: null,
                },
            });
            continue;
        }

        const attemptCount = row.attempt_count + 1;
        const isDead = attemptCount >= MAX_ATTEMPTS;

        await prisma.webhookOutbox.update({
            where: { id: row.id },
            data: {
                status: isDead ? "dead" : "failed",
                attempt_count: attemptCount,
                next_retry_at: isDead ? row.next_retry_at : nextRetryAt(attemptCount),
                last_error: result.message || "Webhook delivery failed",
            },
        });
    }
}

let workerStarted = false;

export function startWebhookOutboxWorker(intervalMs = 30_000) {
    if (workerStarted) {
        return;
    }
    workerStarted = true;

    const tick = () => {
        processWebhookOutboxBatch().catch((err) => {
            console.error("[WebhookOutbox]", err?.message || err);
        });
    };

    tick();
    setInterval(tick, intervalMs);
}