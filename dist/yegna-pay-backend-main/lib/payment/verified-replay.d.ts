import type { Transaction } from "@prisma/client";
export declare function findExistingBankTransaction(transactionId: string): Promise<{
    id: string;
    projectId: string;
    from: string;
    to: string;
    transaction_id: string;
    transaction_status: string;
    created_at: Date;
    currency: string;
    method: string;
    transaction_amount: import("@prisma/client-runtime-utils").Decimal;
    risk_score: number;
} | null>;
export declare function mapTransactionToVerifyData(tx: Transaction): {
    transaction_id: string;
    transaction_amount: number;
    created_at: Date;
    method: string;
    status: string;
    from: string;
    to: string;
    currency: string;
    risk_score: number;
};
export declare function buildVerifiedSuccessPayload(message: string, data: Record<string, unknown>, receiptImageUrl?: string): {
    data: Record<string, unknown>;
    receipt_image_url?: string;
    status: number;
    success: boolean;
    transaction_status: string;
    message: string;
};
//# sourceMappingURL=verified-replay.d.ts.map