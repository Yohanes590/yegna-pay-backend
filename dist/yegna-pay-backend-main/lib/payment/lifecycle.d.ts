export type PaymentLifecycleState = "INITIATED" | "PROCESSING" | "SUCCESS" | "FAILED" | "TIMEOUT";
export declare function upsertPaymentLifecycle(projectId: string, transactionId: string, state: PaymentLifecycleState, metadata?: Record<string, unknown>): Promise<void>;
//# sourceMappingURL=lifecycle.d.ts.map