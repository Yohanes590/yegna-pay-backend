import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { Request } from "express";
import { prisma } from "../prisma.js";

const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PROCESSING_STALE_MS = 5 * 60 * 1000;

export function resolveIdempotencyKey(
    req: Request,
    projectId: string,
    transactionId: string,
    priceAmount: number | string
): string {
    const header = req.headers["idempotency-key"];
    if (typeof header === "string" && header.trim()) {
        return `hdr:${projectId}:${header.trim().slice(0, 200)}`;
    }
    const fingerprint = createHash("sha256")
        .update(`${projectId}|${transactionId}|${priceAmount}`)
        .digest("hex");
    return `fp:${fingerprint}`;
}

export async function getCompletedIdempotency(idempotencyKey: string) {
    const row = await prisma.verificationIdempotency.findUnique({
        where: { idempotency_key: idempotencyKey },
    });
    if (!row || row.state !== "COMPLETED" || row.response_body == null) {
        return null;
    }
    if (row.expires_at.getTime() < Date.now()) {
        return null;
    }
    return {
        http_status: row.http_status ?? 200,
        response_body: row.response_body as Record<string, unknown>,
    };
}

export type IdempotencyClaimResult = "claimed" | "in_progress" | "stale_reclaimed";

export async function claimIdempotencyProcessing(params: {
    idempotencyKey: string;
    projectId: string;
    transactionId: string;
}): Promise<IdempotencyClaimResult> {
    const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);
    const existing = await prisma.verificationIdempotency.findUnique({
        where: { idempotency_key: params.idempotencyKey },
    });

    if (existing?.state === "PROCESSING") {
        const age = Date.now() - existing.updated_at.getTime();
        if (age <= PROCESSING_STALE_MS) {
            return "in_progress";
        }
        await prisma.verificationIdempotency.update({
            where: { id: existing.id },
            data: {
                state: "PROCESSING",
                project_id: params.projectId,
                transaction_id: params.transactionId,
                expires_at: expiresAt,
            },
        });
        return "stale_reclaimed";
    }

    if (existing) {
        await prisma.verificationIdempotency.update({
            where: { id: existing.id },
            data: {
                state: "PROCESSING",
                project_id: params.projectId,
                transaction_id: params.transactionId,
                http_status: null,
                response_body: Prisma.JsonNull,
                expires_at: expiresAt,
            },
        });
        return "claimed";
    }

    try {
        await prisma.verificationIdempotency.create({
            data: {
                idempotency_key: params.idempotencyKey,
                project_id: params.projectId,
                transaction_id: params.transactionId,
                state: "PROCESSING",
                expires_at: expiresAt,
            },
        });
        return "claimed";
    } catch {
        const raced = await prisma.verificationIdempotency.findUnique({
            where: { idempotency_key: params.idempotencyKey },
        });
        if (raced?.state === "PROCESSING") {
            const age = Date.now() - raced.updated_at.getTime();
            return age <= PROCESSING_STALE_MS ? "in_progress" : "stale_reclaimed";
        }
        return "in_progress";
    }
}

export async function completeIdempotency(
    idempotencyKey: string,
    httpStatus: number,
    responseBody: Record<string, unknown>
) {
    const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);
    await prisma.verificationIdempotency.updateMany({
        where: { idempotency_key: idempotencyKey },
        data: {
            state: "COMPLETED",
            http_status: httpStatus,
            response_body: responseBody as Prisma.InputJsonValue,
            expires_at: expiresAt,
        },
    });
}

export async function releaseIdempotency(idempotencyKey: string) {
    await prisma.verificationIdempotency.deleteMany({
        where: {
            idempotency_key: idempotencyKey,
            state: "PROCESSING",
        },
    });
}