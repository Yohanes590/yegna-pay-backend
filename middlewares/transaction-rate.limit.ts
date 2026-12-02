import rateLimit from "express-rate-limit";
import { buildErrorResponse } from "../src/utils/error-registry.js";

function resolveApiKey(req: { headers: Record<string, unknown>; body?: { api_key?: string } }): string {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        return authHeader.slice(7).trim();
    }
    const xApi = req.headers["x-api-key"];
    if (typeof xApi === "string" && xApi.trim()) {
        return xApi.trim();
    }
    if (typeof req.body?.api_key === "string" && req.body.api_key.trim()) {
        return req.body.api_key.trim();
    }
    const forwardedFor = req.headers["x-forwarded-for"];
    if (typeof forwardedFor === "string") {
        return `ip:${forwardedFor.split(",")[0]?.trim() || "unknown"}`;
    }
    return "anonymous";
}

export const TransactionApiRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    validate: {
        trustProxy: false,
        keyGeneratorIpFallback: false,
    },
    keyGenerator: (req: any) => resolveApiKey(req),
    handler: (_req: any, res: any) => {
        const payload = buildErrorResponse("RATE_LIMIT_EXCEEDED", {
            message: "Verification API rate limit exceeded for this API key.",
        });
        res.status(payload.status).json(payload);
    },
});