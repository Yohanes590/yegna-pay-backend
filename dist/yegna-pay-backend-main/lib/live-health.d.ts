export type ProbeSlice = {
    ok: boolean;
    url: string;
    status: number;
    latencyMs: number;
    message: string;
    maintenance: boolean;
};
export type LiveHealthSnapshot = {
    ok: boolean;
    service: "yegna-pay-backend";
    checkedAt: string;
    uptimeSeconds: number;
    eventLoopDelayMs: number;
    memory: {
        rssMb: number;
        heapUsedMb: number;
        heapTotalMb: number;
    };
    database: {
        ok: boolean;
        latencyMs: number;
        message: string;
    };
    maintenance: {
        enabled: boolean;
    };
    frontend: ProbeSlice;
};
export declare function collectLiveHealth(options?: {
    includeFrontend?: boolean;
}): Promise<LiveHealthSnapshot>;
//# sourceMappingURL=live-health.d.ts.map