import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
export async function appendPaymentAuditLog(projectId, transactionId, action, detail) {
    try {
        await prisma.paymentAuditLog.create({
            data: {
                project_id: projectId,
                transaction_id: transactionId,
                action,
                ...(detail ? { detail: detail } : {}),
            },
        });
    }
    catch (err) {
        console.error("[PaymentAuditLog]", err instanceof Error ? err.message : err);
    }
}
//# sourceMappingURL=audit-log.js.map