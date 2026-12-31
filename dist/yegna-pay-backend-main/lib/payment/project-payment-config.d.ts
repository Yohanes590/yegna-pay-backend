export declare function parseAmountTolerance(value: unknown): {
    ok: true;
    value: number | null;
} | {
    ok: false;
    message: string;
};
export declare function validateReceiverAccountNumber(raw: unknown): {
    ok: true;
    digits: string;
} | {
    ok: false;
    message: string;
};
export declare function amountWithinTolerance(transferred: number, requested: number, plus: number | null | undefined, minus: number | null | undefined): boolean;
export declare function normalizeProjectPaymentPatch(body: Record<string, unknown>): {
    ok: true;
    patch: Record<string, unknown>;
} | {
    ok: false;
    message: string;
};
//# sourceMappingURL=project-payment-config.d.ts.map