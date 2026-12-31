import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";

export async function appendPaymentAuditLog(
    projectId: string,
    transactionId: string | null,
    action: string,
    detail?: Record<string, unknown>
) {
    try {
        await prisma.paymentAuditLog.create({
            data: {
                project_id: projectId,
                transaction_id: transactionId,
                action,
                ...(detail ? { detail: detail as Prisma.InputJsonValue } : {}),
            },
        });
    } catch (err: unknown) {
        console.error(
            "[PaymentAuditLog]",
            err instanceof Error ? err.message : err
        );
    }
}