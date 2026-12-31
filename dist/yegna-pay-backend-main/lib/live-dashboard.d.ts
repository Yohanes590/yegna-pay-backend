export type DashboardLog = {
    id: string;
    event: string;
    message: string;
    transaction_status: string;
    transaction_bank: string;
    created_at: string;
};
export type DashboardFeedItem = {
    transaction_id: string;
    amount: number;
    status: string;
    outcome: string;
    merchant: string;
    project: string;
    created_at: string;
    errorKey: string;
};
export type LiveDashboardSnapshot = {
    checkedAt: string;
    volume: number;
    paymentCount: number;
    revenue: number;
    dates: string[];
    accounts: {
        total: number;
        active: number;
        inactive: number;
    };
    metrics: {
        txToday: number;
        successToday: number;
        failedToday: number;
        pendingToday: number;
        successRate: number;
        expectedRevenue: number;
        paymentVolume: number;
        lowQuotaMerchants: number;
        webhookGapProjects: number;
    };
    failureBreakdown: Record<string, number>;
    bankHealth: {
        bank: string;
        successRate: number;
        total: number;
        circuitOpen: boolean;
    }[];
    liveFeed: DashboardFeedItem[];
    logs: DashboardLog[];
    maintenance: boolean;
};
export declare function collectLiveDashboard(): Promise<LiveDashboardSnapshot>;
export declare function noteDashboardPayment(input: {
    transaction_id: string;
    amount: number;
    status: string;
    risk_score?: number;
    merchant?: string;
    project?: string;
    created_at?: Date;
}): void;
export declare function noteDashboardLog(input: {
    id: string;
    event: string;
    message: string;
    transaction_status: string;
    transaction_bank: string;
    created_at?: Date;
}): void;
//# sourceMappingURL=live-dashboard.d.ts.map