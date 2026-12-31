import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accountsForBank, matchReceiverForBank, parseReceiverAccountsList, resolveProjectReceiverAccounts, } from "../lib/payment/receiver-accounts.js";
describe("receiver accounts", () => {
    it("parses multiple banks and duplicate CBE rows", () => {
        const parsed = parseReceiverAccountsList([
            { platform: "CBE", account_number: "013201568261800" },
            { platform: "cbe", account_number: "100011112222" },
            { platform: "AWASH", account_number: "12345678" },
        ]);
        assert.equal(parsed.ok, true);
        if (parsed.ok) {
            assert.equal(parsed.accounts.length, 3);
            assert.equal(parsed.accounts[2]?.platform, "AWASH");
        }
    });
    it("filters accounts by transaction bank", () => {
        const all = [
            { platform: "CBE", account_number: "111122223333" },
            { platform: "CBE", account_number: "444455556666" },
            { platform: "AWASH", account_number: "999988887777" },
        ];
        assert.equal(accountsForBank(all, "CBE").length, 2);
        assert.equal(accountsForBank(all, "BOA").length, 0);
    });
    it("matches when any configured account for that bank works", () => {
        const result = matchReceiverForBank({
            receiptReceiver: "natan-1800",
            expectedName: "natan",
            bankCode: "CBE",
            accounts: [
                { platform: "CBE", account_number: "000000000000" },
                { platform: "CBE", account_number: "013201568261800" },
            ],
        });
        assert.equal(result.ok, true);
    });
    it("migrates legacy single account as CBE", () => {
        const rows = resolveProjectReceiverAccounts({ receiver_account_number: "013201568261800" });
        assert.equal(rows.length, 1);
        assert.equal(rows[0]?.platform, "CBE");
    });
});
//# sourceMappingURL=receiver-accounts.test.js.map