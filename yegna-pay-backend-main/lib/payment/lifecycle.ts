import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { appendPaymentAuditLog } from "./audit-log.js";

export type PaymentLifecycleState =
    | "INITIATED"
    | "PROCESSING"
    | "SUCCESS"
    | "FAILED"
    | "TIMEOUT";

export async function upsertPaymentLifecycle(
    projectId: string,
    transactionId: string,
    state: PaymentLifecycleState,
    metadata?: Record<string, unknown>
) {
    await prisma.paymentLifecycle.upsert({
        where: {
            project_id_transaction_id: {
                project_id: projectId,
                transaction_id: transactionId,
            },
        },
        create: {
            project_id: projectId,
            transaction_id: transactionId,
            state,
            ...(metadata ? { metadata: metadata as Prisma.InputJsonValue } : {}),
        },
        update: {
            state,
            ...(metadata ? { metadata: metadata as Prisma.InputJsonValue } : {}),
        },
    });
    await appendPaymentAuditLog(projectId, transactionId, `lifecycle:${state}`, metadata);
}