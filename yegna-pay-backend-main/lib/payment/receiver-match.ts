import { normalizeBankReceiptName } from "./bank-name.js";

export function digitsOnlyAccount(raw: unknown): string {
    return String(raw ?? "").replace(/\D/g, "");
}

export function receiverAccountLastFour(accountNumber: string): string {
    const digits = digitsOnlyAccount(accountNumber);
    return digits.length >= 4 ? digits.slice(-4) : "";
}

/** Step 1: exact normalized name. Step 2: name-last4 and name-last4. */
export function matchReceiverOnReceipt(
    receiptReceiver: string,
    expectedName: string,
    accountNumber: string
): { ok: true; step: 1 | 2; matched: string } | { ok: false } {
    const receipt = normalizeBankReceiptName(receiptReceiver);
    if (!receipt) return { ok: false };

    const direct = normalizeBankReceiptName(expectedName);
    if (direct && receipt === direct) {
        return { ok: true, step: 1, matched: direct };
    }

    const last4 = receiverAccountLastFour(accountNumber);
    if (!last4) return { ok: false };

    const rawName = String(expectedName ?? "").trim();
    const fallbackA = normalizeBankReceiptName(`${rawName}-${last4}`);
    const fallbackB = normalizeBankReceiptName(`${rawName}-${last4}.`);

    if (fallbackA && receipt === fallbackA) {
        return { ok: true, step: 2, matched: fallbackA };
    }
    if (fallbackB && receipt === fallbackB) {
        return { ok: true, step: 2, matched: fallbackB };
    }

    return { ok: false };
}