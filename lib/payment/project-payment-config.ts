import { parseReceiverAccountsList, primaryLegacyAccountNumber } from "./receiver-accounts.js";
import { digitsOnlyAccount } from "./receiver-match.js";

export function parseAmountTolerance(value: unknown): { ok: true; value: number | null } | { ok: false; message: string } {
    if (value === null || value === undefined || value === "") {
        return { ok: true, value: null };
    }
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
        return { ok: false, message: "Birr difference must be a whole number 0 or greater." };
    }
    return { ok: true, value: n };
}

export function validateReceiverAccountNumber(raw: unknown): { ok: true; digits: string } | { ok: false; message: string } {
    const digits = digitsOnlyAccount(raw);
    if (digits.length < 4) {
        return { ok: false, message: "Receiver account number is required (at least 4 digits)." };
    }
    return { ok: true, digits };
}

export function amountWithinTolerance(
    transferred: number,
    requested: number,
    plus: number | null | undefined,
    minus: number | null | undefined
): boolean {
    const p = plus ?? 0;
    const m = minus ?? 0;
    if (p === 0 && m === 0) {
        return transferred === requested;
    }
    const min = requested - m;
    const max = requested + p;
    return transferred >= min && transferred <= max;
}

export function normalizeProjectPaymentPatch(body: Record<string, unknown>):
    | { ok: true; patch: Record<string, unknown> }
    | { ok: false; message: string } {
    const patch: Record<string, unknown> = {};

    if (body.receiver_accounts !== undefined) {
        const parsed = parseReceiverAccountsList(body.receiver_accounts);
        if (!parsed.ok) return parsed;
        patch.receiver_accounts = parsed.accounts;
        const legacy = primaryLegacyAccountNumber(parsed.accounts);
        patch.receiver_account_number = legacy;
    } else if (body.receiver_account_number !== undefined) {
        const account = validateReceiverAccountNumber(body.receiver_account_number);
        if (!account.ok) return account;
        patch.receiver_account_number = account.digits;
        patch.receiver_accounts = [{ platform: "CBE", account_number: account.digits }];
    }

    if (body.amount_tolerance_plus !== undefined) {
        const plus = parseAmountTolerance(body.amount_tolerance_plus);
        if (!plus.ok) return plus;
        patch.amount_tolerance_plus = plus.value;
    }

    if (body.amount_tolerance_minus !== undefined) {
        const minus = parseAmountTolerance(body.amount_tolerance_minus);
        if (!minus.ok) return minus;
        patch.amount_tolerance_minus = minus.value;
    }

    return { ok: true, patch };
}