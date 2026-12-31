export declare function normalizeReceiptReference(raw: unknown): string;
export type ReceiptClaim = {
    ok: true;
    key: string | null;
} | {
    ok: false;
    reference: string;
    transactionId: string;
    projectId: string;
};
/**
 * Atomically reserves the bank's own receipt reference so the same payment
 * cannot be verified again through a different link or ID format.
 */
export declare function claimReceiptReference(params: {
    reference: unknown;
    projectId: string;
    transactionId: string;
}): Promise<ReceiptClaim>;
export declare function isReceiptReferenceClaimed(raw: unknown): Promise<boolean>;
export declare function markReceiptReferenceUsed(key: string | null): Promise<void>;
export declare function releaseReceiptReference(key: string | null): Promise<void>;
/** Every spelling a merchant might send for one CBE/BOA/Awash reference. */
export declare function transactionIdVariants(...ids: unknown[]): string[];
//# sourceMappingURL=receipt-guard.d.ts.map