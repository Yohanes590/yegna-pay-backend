import type { Transaction } from "@prisma/client";
import { prisma } from "../prisma.js";

export async function findExistingBankTransaction(transactionId: string) {
    return prisma.transaction.findFirst({
        where: {
            OR: [
                { transaction_id: transactionId },
                { transaction_id: `?id=${transactionId}` },
                { transaction_id: `?trx=${transactionId}` },
            ],
        },
    });
}

export function mapTransactionToVerifyData(tx: Transaction) {
    return {
        transaction_id: tx.transaction_id,
        transaction_amount: Number(tx.transaction_amount),
        created_at: tx.created_at,
        method: tx.method,
        status: tx.transaction_status,
        from: tx.from,
        to: tx.to,
        currency: tx.currency,
        risk_score: tx.risk_score,
    };
}

export function buildVerifiedSuccessPayload(
    message: string,
    data: Record<string, unknown>,
    receiptImageUrl?: string
) {
    return {
        status: 200,
        success: true,
        transaction_status: "VERIFIED",
        message,
        ...(receiptImageUrl ? { receipt_image_url: receiptImageUrl } : {}),
        data,
    };
}