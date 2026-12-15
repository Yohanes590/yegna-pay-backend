import { prisma } from "./prisma.js"
import { isMaintenanceModeEnabled } from "./platform-maintenance.js"
import { getLiveHub } from "./live-socket.js"

export type DashboardLog = {
    id: string
    event: string
    message: string
    transaction_status: string
    transaction_bank: string
    created_at: string
}

export type DashboardFeedItem = {
    transaction_id: string
    amount: number
    status: string
    outcome: string
    merchant: string
    project: string
    created_at: string
    errorKey: string
}

export type LiveDashboardSnapshot = {
    checkedAt: string
    volume: number
    paymentCount: number
    revenue: number
    dates: string[]
    accounts: {
        total: number
        active: number
        inactive: number
    }
    metrics: {
        txToday: number
        successToday: number
        failedToday: number
        pendingToday: number
        successRate: number
        expectedRevenue: number
        paymentVolume: number
        lowQuotaMerchants: number
        webhookGapProjects: number
    }
    failureBreakdown: Record<string, number>
    bankHealth: { bank: string; successRate: number; total: number; circuitOpen: boolean }[]
    liveFeed: DashboardFeedItem[]
    logs: DashboardLog[]
    maintenance: boolean
}

const ERROR_KEYS = ["AMOUNT_MISMATCH", "RECEIVER_MISMATCH", "BANK_UNAVAILABLE", "EXPIRED", "DUPLICATE", "TIMEOUT"] as const
const FULL_REFRESH_MS = 90_000

function inferErrorKey(message?: string, status?: string) {
    const text = `${message || ""} ${status || ""}`.toUpperCase()
    for (const key of ERROR_KEYS) {
        if (text.includes(key.replace("_", " ")) || text.includes(key)) return key
    }
    if (text.includes("DUPLICAT")) return "DUPLICATE"
    if (text.includes("TIMEOUT") || text.includes("TIMED OUT")) return "TIMEOUT"
    if (text.includes("EXPIR")) return "EXPIRED"
    if (text.includes("AMOUNT")) return "AMOUNT_MISMATCH"
    if (text.includes("RECEIVER")) return "RECEIVER_MISMATCH"
    if (text.includes("BANK") && text.includes("UNAVAILABLE")) return "BANK_UNAVAILABLE"
    if (status && status !== "success" && status !== "verified") return "UNKNOWN_FAILURE"
    return "NONE"
}

function mapOutcome(status?: string) {
    const s = (status || "").toLowerCase()
    if (["success", "verified", "settled"].includes(s)) return "SUCCESS"
    if (s.includes("pending")) return "PENDING"
    if (s.includes("duplicate")) return "DUPLICATE"
    if (s.includes("timeout")) return "TIMEOUT"
    if (s) return "FAILED"
    return "PENDING"
}

function startOfDay(d = new Date()) {
    const x = new Date(d)
    x.setHours(0, 0, 0, 0)
    return x
}

function successRate(success: number, total: number) {
    return total ? Math.round((success / total) * 100) : 0
}

let snapshot: LiveDashboardSnapshot | null = null
let lastFullRefresh = 0
let inflight: Promise<LiveDashboardSnapshot> | null = null

function publish(next: LiveDashboardSnapshot) {
    snapshot = next
    getLiveHub("dashboard")?.push(next)
}

async function queryDashboard(): Promise<LiveDashboardSnapshot> {
    const today = startOfDay()
    const [transactions, logs, accountCounts, lowQuota, webhookGaps, revenueAgg, txAgg, maintenance] = await Promise.all([
        prisma.transaction.findMany({
            orderBy: { created_at: "desc" },
            take: 60,
            select: {
                transaction_id: true,
                transaction_amount: true,
                transaction_status: true,
                risk_score: true,
                created_at: true,
                projects: {
                    select: {
                        project_name: true,
                        user: { select: { full_name: true } },
                    },
                },
            },
        }),
        prisma.transactionLog.findMany({
            orderBy: { created_at: "desc" },
            take: 24,
            select: {
                id: true,
                event: true,
                message: true,
                transaction_status: true,
                transaction_bank: true,
                created_at: true,
            },
        }),
        prisma.users.groupBy({
            by: ["account_status"],
            _count: { _all: true },
        }),
        prisma.users.count({ where: { request_available: { lt: 100 } } }),
        prisma.projects.findMany({ select: { call_back_url: true } }),
        prisma.revenue.aggregate({ _sum: { paid_requests: true } }),
        prisma.transaction.aggregate({
            _sum: { transaction_amount: true },
            _count: true,
        }),
        isMaintenanceModeEnabled().catch(() => false),
    ])

    const active = accountCounts
        .filter((row) => row.account_status === "active")
        .reduce((sum, row) => sum + row._count._all, 0)
    const totalAccounts = accountCounts.reduce((sum, row) => sum + row._count._all, 0)
    const txToday = transactions.filter((tx) => tx.created_at >= today)
    const successToday = txToday.filter((tx) => mapOutcome(tx.transaction_status) === "SUCCESS").length
    const pendingToday = txToday.filter((tx) => mapOutcome(tx.transaction_status) === "PENDING").length
    const failedToday = Math.max(0, txToday.length - successToday - pendingToday)
    const failureBreakdown: Record<string, number> = {}
    logs.forEach((log) => {
        const key = inferErrorKey(log.message, log.transaction_status)
        if (key === "NONE") return
        failureBreakdown[key] = (failureBreakdown[key] || 0) + 1
    })
    const bankStats: Record<string, { total: number; success: number }> = {}
    logs.forEach((log) => {
        const bank = log.transaction_bank || "Unknown"
        if (!bankStats[bank]) bankStats[bank] = { total: 0, success: 0 }
        bankStats[bank].total += 1
        if (mapOutcome(log.transaction_status) === "SUCCESS") bankStats[bank].success += 1
    })

    return {
        checkedAt: new Date().toISOString(),
        volume: Number(txAgg._sum.transaction_amount || 0),
        paymentCount: txAgg._count,
        revenue: Number(revenueAgg._sum.paid_requests || 0),
        dates: transactions.map((tx) => tx.created_at.toISOString()),
        accounts: {
            total: totalAccounts,
            active,
            inactive: Math.max(0, totalAccounts - active),
        },
        metrics: {
            txToday: txToday.length,
            successToday,
            failedToday,
            pendingToday,
            successRate: successRate(successToday, txToday.length),
            expectedRevenue: Number(revenueAgg._sum.paid_requests || 0),
            paymentVolume: Number(txAgg._sum.transaction_amount || 0),
            lowQuotaMerchants: lowQuota,
            webhookGapProjects: webhookGaps.filter((project) => !project.call_back_url || project.call_back_url.length < 8).length,
        },
        failureBreakdown,
        bankHealth: Object.entries(bankStats).map(([bank, stat]) => ({
            bank,
            successRate: successRate(stat.success, stat.total),
            total: stat.total,
            circuitOpen: stat.total >= 10 && stat.success / stat.total < 0.5,
        })),
        liveFeed: transactions.slice(0, 15).map((tx) => ({
            transaction_id: tx.transaction_id,
            amount: Number(tx.transaction_amount),
            status: tx.transaction_status,
            outcome: mapOutcome(tx.transaction_status),
            merchant: tx.projects?.user?.full_name || "",
            project: tx.projects?.project_name || "",
            created_at: tx.created_at.toISOString(),
            errorKey: inferErrorKey(undefined, tx.transaction_status),
        })),
        logs: logs.slice(0, 12).map((log) => ({
            id: log.id,
            event: log.event,
            message: log.message,
            transaction_status: log.transaction_status,
            transaction_bank: log.transaction_bank,
            created_at: log.created_at.toISOString(),
        })),
        maintenance,
    }
}

export async function collectLiveDashboard(): Promise<LiveDashboardSnapshot> {
    const now = Date.now()
    if (snapshot && now - lastFullRefresh < FULL_REFRESH_MS) return snapshot
    if (inflight) return inflight
    inflight = queryDashboard()
        .then((value) => {
            snapshot = value
            lastFullRefresh = Date.now()
            return value
        })
        .finally(() => {
            inflight = null
        })
    return inflight
}

export function noteDashboardPayment(input: {
    transaction_id: string
    amount: number
    status: string
    risk_score?: number
    merchant?: string
    project?: string
    created_at?: Date
}) {
    if (!snapshot) return
    const createdAt = (input.created_at || new Date()).toISOString()
    const outcome = mapOutcome(input.status)
    const today = startOfDay().toISOString()
    const isToday = createdAt >= today
    const metrics = { ...snapshot.metrics }
    if (isToday) {
        metrics.txToday += 1
        if (outcome === "SUCCESS") metrics.successToday += 1
        else if (outcome === "PENDING") metrics.pendingToday += 1
        else metrics.failedToday += 1
        metrics.successRate = successRate(metrics.successToday, metrics.txToday)
    }
    const nextVolume = snapshot.volume + Number(input.amount || 0)
    metrics.paymentVolume = nextVolume

    publish({
        ...snapshot,
        checkedAt: new Date().toISOString(),
        volume: nextVolume,
        paymentCount: snapshot.paymentCount + 1,
        dates: [createdAt, ...snapshot.dates].slice(0, 400),
        metrics,
        liveFeed: [
            {
                transaction_id: input.transaction_id,
                amount: Number(input.amount || 0),
                status: input.status,
                outcome,
                merchant: input.merchant || "",
                project: input.project || "",
                created_at: createdAt,
                errorKey: inferErrorKey(undefined, input.status),
            },
            ...snapshot.liveFeed.filter((row) => row.transaction_id !== input.transaction_id),
        ].slice(0, 15),
    })
}

export function noteDashboardLog(input: {
    id: string
    event: string
    message: string
    transaction_status: string
    transaction_bank: string
    created_at?: Date
}) {
    if (!snapshot) return
    const createdAt = (input.created_at || new Date()).toISOString()
    const key = inferErrorKey(input.message, input.transaction_status)
    const failureBreakdown = { ...snapshot.failureBreakdown }
    if (key !== "NONE") failureBreakdown[key] = (failureBreakdown[key] || 0) + 1

    const bank = input.transaction_bank || "Unknown"
    const bankMap = new Map(snapshot.bankHealth.map((row) => [row.bank, { ...row }]))
    const current = bankMap.get(bank) || { bank, successRate: 0, total: 0, circuitOpen: false }
    const successCount = Math.round((current.successRate / 100) * current.total)
    current.total += 1
    const nextSuccess = mapOutcome(input.transaction_status) === "SUCCESS" ? successCount + 1 : successCount
    current.successRate = successRate(nextSuccess, current.total)
    current.circuitOpen = current.total >= 10 && nextSuccess / current.total < 0.5
    bankMap.set(bank, current)

    publish({
        ...snapshot,
        checkedAt: new Date().toISOString(),
        failureBreakdown,
        bankHealth: Array.from(bankMap.values()),
        logs: [
            {
                id: input.id,
                event: input.event,
                message: input.message,
                transaction_status: input.transaction_status,
                transaction_bank: input.transaction_bank,
                created_at: createdAt,
            },
            ...snapshot.logs.filter((row) => row.id !== input.id),
        ].slice(0, 12),
    })
}
