export type ProjectReceiverAccount = {
    platform: string;
    account_number: string;
};
export declare function resolveProjectReceiverAccounts(project: {
    receiver_accounts?: unknown;
    receiver_account_number?: string | null;
}): ProjectReceiverAccount[];
export declare function accountsForBank(accounts: ProjectReceiverAccount[], bankCode: string): ProjectReceiverAccount[];
export declare function parseReceiverAccountsList(raw: unknown): {
    ok: true;
    accounts: ProjectReceiverAccount[];
} | {
    ok: false;
    message: string;
};
export declare function matchReceiverForBank(params: {
    receiptReceiver: string;
    expectedName: string;
    bankCode: string;
    accounts: ProjectReceiverAccount[];
}): {
    ok: true;
    step: 1 | 2;
} | {
    ok: false;
    message: string;
};
/** Keeps legacy single column in sync (first account for that bank, else first row). */
export declare function primaryLegacyAccountNumber(accounts: ProjectReceiverAccount[]): string | null;
//# sourceMappingURL=receiver-accounts.d.ts.map