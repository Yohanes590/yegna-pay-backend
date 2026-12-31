import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { appendPaymentAuditLog } from "./audit-log.js";
export async function upsertPaymentLifecycle(projectId, transactionId, state, metadata) {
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
            ...(metadata ? { metadata: metadata } : {}),
        },
        update: {
            state,
            ...(metadata ? { metadata: metadata } : {}),
        },
    });
    await appendPaymentAuditLog(projectId, transactionId, `lifecycle:${state}`, metadata);
}
//# sourceMappingURL=lifecycle.js.map