export declare function digitsOnlyAccount(raw: unknown): string;
export declare function receiverAccountLastFour(accountNumber: string): string;
/** Step 1: exact normalized name. Step 2: name-last4 and name-last4. */
export declare function matchReceiverOnReceipt(receiptReceiver: string, expectedName: string, accountNumber: string): {
    ok: true;
    step: 1 | 2;
    matched: string;
} | {
    ok: false;
};
//# sourceMappingURL=receiver-match.d.ts.map