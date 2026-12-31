import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchReceiverOnReceipt } from "../lib/payment/receiver-match.js";
import { amountWithinTolerance } from "../lib/payment/project-payment-config.js";
describe("receiver match", () => {
    it("matches direct normalized name", () => {
        const result = matchReceiverOnReceipt("Natan Abebe", "natan abebe", "013201568261800");
        assert.equal(result.ok, true);
        if (result.ok)
            assert.equal(result.step, 1);
    });
    it("falls back to name-last4 without dot", () => {
        const result = matchReceiverOnReceipt("natan-1800", "natan", "013201568261800");
        assert.equal(result.ok, true);
        if (result.ok)
            assert.equal(result.step, 2);
    });
    it("falls back to name-last4 with trailing dot", () => {
        const result = matchReceiverOnReceipt("NATAN-1800.", "natan", "013201568261800");
        assert.equal(result.ok, true);
        if (result.ok)
            assert.equal(result.step, 2);
    });
    it("fails when neither pattern matches", () => {
        const result = matchReceiverOnReceipt("wrong recipient", "natan", "013201568261800");
        assert.equal(result.ok, false);
    });
});
describe("amount tolerance", () => {
    it("requires exact match when tolerances are empty", () => {
        assert.equal(amountWithinTolerance(2700, 2699, null, null), false);
        assert.equal(amountWithinTolerance(2699, 2699, null, null), true);
    });
    it("allows plus and minus windows", () => {
        assert.equal(amountWithinTolerance(2700, 2699, 2, 2), true);
        assert.equal(amountWithinTolerance(2697, 2699, 2, 2), true);
        assert.equal(amountWithinTolerance(2702, 2699, 2, 2), false);
        assert.equal(amountWithinTolerance(2696, 2699, 2, 2), false);
    });
});
//# sourceMappingURL=receiver-match.test.js.map