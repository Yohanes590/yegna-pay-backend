import { prisma } from "../../lib/prisma.js";
import { transactionIdVariants } from "../../lib/payment/receipt-guard.js";
export async function TransactionIDCheck(targetID) {
    const variants = transactionIdVariants(targetID);
    const [RevenueIDCheck, TransactionID] = await Promise.all([
        prisma.revenue.findFirst({
            where: { id: { in: variants } },
            select: { id: true },
        }),
        prisma.transaction.findFirst({
            where: { transaction_id: { in: variants } },
            select: { id: true },
        }),
    ]);
    if (TransactionID || RevenueIDCheck) {
        return {
            status: false,
            message: "Transaction ID Duplicated!",
            transaction_id: targetID
        };
    }
    return {
        status: true,
        message: "Valid Transaction ID",
        transaction_id: null
    };
}
//# sourceMappingURL=transaction-id-check.js.map