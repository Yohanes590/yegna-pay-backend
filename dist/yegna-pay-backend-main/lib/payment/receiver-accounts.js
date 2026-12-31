import { listEnabledBanks } from "../../modules/verification/bank.registry.js";
import { digitsOnlyAccount } from "./receiver-match.js";
import { matchReceiverOnReceipt } from "./receiver-match.js";
function enabledPlatforms() {
    return new Set(listEnabledBanks().map((b) => b.platform.toUpperCase()));
}
export function resolveProjectReceiverAccounts(project) {
    const raw = project.receiver_accounts;
    if (Array.isArray(raw) && raw.length > 0) {
        const parsed = parseReceiverAccountsList(raw);
        if (parsed.ok)
            return parsed.accounts;
    }
    const legacy = digitsOnlyAccount(project.receiver_account_number);
    if (legacy.length >= 4) {
        return [{ platform: "CBE", account_number: legacy }];
    }
    return [];
}
export function accountsForBank(accounts, bankCode) {
    const bank = bankCode.toUpperCase();
    return accounts.filter((row) => row.platform.toUpperCase() === bank);
}
export function parseReceiverAccountsList(raw) {
    if (!Array.isArray(raw) || raw.length === 0) {
        return { ok: false, message: "Add at least one receiver bank account." };
    }
    const platforms = enabledPlatforms();
    const accounts = [];
    for (const entry of raw) {
        if (!entry || typeof entry !== "object") {
            return { ok: false, message: "Invalid receiver account entry." };
        }
        const row = entry;
        const platform = String(row.platform ?? "")
            .trim()
            .toUpperCase();
        const digits = digitsOnlyAccount(row.account_number);
        if (!platform || !platforms.has(platform)) {
            return {
                ok: false,
                message: `Unsupported or missing bank. Choose one of: ${Array.from(platforms).join(", ")}.`,
            };
        }
        if (digits.length < 4) {
            return { ok: false, message: "Each account number needs at least 4 digits." };
        }
        accounts.push({ platform, account_number: digits });
    }
    return { ok: true, accounts };
}
export function matchReceiverForBank(params) {
    const bankAccounts = accountsForBank(params.accounts, params.bankCode);
    if (bankAccounts.length === 0) {
        return {
            ok: false,
            message: `No receiver account is configured for ${params.bankCode}. Add one in project settings.`,
        };
    }
    for (const account of bankAccounts) {
        const match = matchReceiverOnReceipt(params.receiptReceiver, params.expectedName, account.account_number);
        if (match.ok) {
            return { ok: true, step: match.step };
        }
    }
    return { ok: false, message: "Receiver information does not match the project recipient" };
}
/** Keeps legacy single column in sync (first account for that bank, else first row). */
export function primaryLegacyAccountNumber(accounts) {
    const cbe = accounts.find((a) => a.platform === "CBE");
    return cbe?.account_number ?? accounts[0]?.account_number ?? null;
}
//# sourceMappingURL=receiver-accounts.js.map