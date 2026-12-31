import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeRuntimeDatabaseUrl } from "../lib/database-url.js";
describe("normalizeRuntimeDatabaseUrl", () => {
    it("encodes unescaped slash and special characters in database password", () => {
        const input = '  "postgresql://postgres.projref:pass/word@123@aws-1-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true"  ';
        const normalized = normalizeRuntimeDatabaseUrl(input);
        const parsed = new URL(normalized);
        assert.equal(parsed.username, "postgres.projref");
        assert.equal(decodeURIComponent(parsed.password), "pass/word@123");
        assert.equal(parsed.hostname, "aws-1-eu-west-1.pooler.supabase.com");
        assert.equal(parsed.port, "6543");
        assert.equal(parsed.pathname, "/postgres");
        assert.equal(parsed.searchParams.get("pgbouncer"), "true");
        assert.equal(parsed.searchParams.get("sslmode"), "require");
        assert.equal(parsed.searchParams.get("uselibpqcompat"), "true");
    });
    it("does not double-encode already encoded passwords", () => {
        const input = "postgresql://postgres.projref:fvRRt_L-Ci.GK4%2F@aws-1-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true";
        const normalized = normalizeRuntimeDatabaseUrl(input);
        const parsed = new URL(normalized);
        assert.equal(decodeURIComponent(parsed.password), "fvRRt_L-Ci.GK4/");
    });
    it("strips channel_binding and preserves sslmode=require for Neon URLs", () => {
        const input = "postgresql://user:secret@ep-demo-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
        const normalized = normalizeRuntimeDatabaseUrl(input);
        const parsed = new URL(normalized);
        assert.equal(parsed.searchParams.has("channel_binding"), false);
        assert.equal(parsed.searchParams.get("sslmode"), "require");
        assert.equal(parsed.searchParams.has("uselibpqcompat"), false);
    });
});
//# sourceMappingURL=database-url.test.js.map