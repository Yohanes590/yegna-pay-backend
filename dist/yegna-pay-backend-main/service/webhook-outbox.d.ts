export declare function enqueueWebhook(projectId: string, targetUrl: string, payload: Record<string, unknown>): Promise<void>;
export declare function processWebhookOutboxBatch(): Promise<void>;
export declare function startWebhookOutboxWorker(intervalMs?: number): void;
//# sourceMappingURL=webhook-outbox.d.ts.map