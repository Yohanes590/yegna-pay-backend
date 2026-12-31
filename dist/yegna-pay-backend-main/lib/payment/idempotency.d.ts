import type { Request } from "express";
export declare function resolveIdempotencyKey(req: Request, projectId: string, transactionId: string, priceAmount: number | string): string;
export declare function getCompletedIdempotency(idempotencyKey: string): Promise<{
    http_status: number;
    response_body: Record<string, unknown>;
} | null>;
export type IdempotencyClaimResult = "claimed" | "in_progress" | "stale_reclaimed";
export declare function claimIdempotencyProcessing(params: {
    idempotencyKey: string;
    projectId: string;
    transactionId: string;
}): Promise<IdempotencyClaimResult>;
export declare function completeIdempotency(idempotencyKey: string, httpStatus: number, responseBody: Record<string, unknown>): Promise<void>;
export declare function releaseIdempotency(idempotencyKey: string): Promise<void>;
//# sourceMappingURL=idempotency.d.ts.map