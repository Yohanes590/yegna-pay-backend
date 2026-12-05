import { monitorEventLoopDelay } from "node:perf_hooks"
import { prisma } from "./prisma.js"
import { isMaintenanceModeEnabled } from "./platform-maintenance.js"
import { getPrimaryClientUrl } from "./cors-origins.js"

const loopDelay = monitorEventLoopDelay({ resolution: 20 })
loopDelay.enable()

export type ProbeSlice = {
    ok: boolean
    url: string
    status: number
    latencyMs: number
    message: string
    maintenance: boolean
}

export type LiveHealthSnapshot = {
    ok: boolean
    service: "yegna-pay-backend"
    checkedAt: string
    uptimeSeconds: number
    eventLoopDelayMs: number
    memory: {
        rssMb: number
        heapUsedMb: number
        heapTotalMb: number
    }
    database: {
        ok: boolean
        latencyMs: number
        message: string
    }
    maintenance: { enabled: boolean }
    frontend: ProbeSlice
}

function mb(bytes: number) {
    return Math.round((bytes / 1024 / 1024) * 10) / 10
}

function frontendBaseUrl() {
    const raw =
        process.env.YEGNAPAY_FRONTEND ||
        process.env.MERCHANT_FRONTEND_URL ||
        process.env.CLIENT_URL?.split(",")[0] ||
        getPrimaryClientUrl()
    const cleaned = (raw || "https://yegnapay.com").trim().replace(/\/+$/, "")
    return cleaned || "https://yegnapay.com"
}

let dbPingCache: { at: number; value: LiveHealthSnapshot["database"] } | null = null
const DB_PING_MS = 30_000

async function pingDatabase() {
    const now = Date.now()
    if (dbPingCache && now - dbPingCache.at < DB_PING_MS) return dbPingCache.value
    const started = Date.now()
    try {
        await prisma.$queryRaw`SELECT 1`
        const value = { ok: true, latencyMs: Date.now() - started, message: "Connected" }
        dbPingCache = { at: now, value }
        return value
    } catch (error: unknown) {
        const value = {
            ok: false,
            latencyMs: Date.now() - started,
            message: error instanceof Error ? error.message : "Database unreachable",
        }
        dbPingCache = { at: now, value }
        return value
    }
}

async function probeFrontend(): Promise<ProbeSlice> {
    const url = `${frontendBaseUrl()}/api/health`
    const started = Date.now()
    try {
        const response = await fetch(url, {
            method: "GET",
            redirect: "follow",
            signal: AbortSignal.timeout(8_000),
            headers: { Accept: "application/json" },
        })
        const latencyMs = Date.now() - started
        let maintenance = false
        let message = response.ok ? "Reachable" : `HTTP ${response.status}`
        const contentType = response.headers.get("content-type") || ""
        if (contentType.includes("json")) {
            const body = (await response.json()) as {
                ok?: boolean
                maintenance?: boolean
                service?: string
                message?: string
            }
            maintenance = Boolean(body.maintenance)
            if (body.service) message = body.ok === false ? body.message || "Unhealthy" : `${body.service} live`
            return {
                ok: response.ok && body.ok !== false,
                url,
                status: response.status,
                latencyMs,
                message,
                maintenance,
            }
        }
        return {
            ok: response.ok,
            url,
            status: response.status,
            latencyMs,
            message,
            maintenance: false,
        }
    } catch (error: unknown) {
        return {
            ok: false,
            url,
            status: 0,
            latencyMs: Date.now() - started,
            message: error instanceof Error ? error.message : "Website probe failed",
            maintenance: false,
        }
    }
}

const cache = new Map<string, { at: number; value: LiveHealthSnapshot }>()
const CACHE_MS = 8_000

export async function collectLiveHealth(options?: { includeFrontend?: boolean }): Promise<LiveHealthSnapshot> {
    const includeFrontend = options?.includeFrontend !== false
    const cacheKey = includeFrontend ? "full" : "local"
    const now = Date.now()
    const hit = cache.get(cacheKey)
    if (hit && now - hit.at < CACHE_MS) return hit.value

    const mem = process.memoryUsage()
    const [database, maintenanceEnabled, frontend] = await Promise.all([
        pingDatabase(),
        isMaintenanceModeEnabled().catch(() => false),
        includeFrontend
            ? probeFrontend()
            : Promise.resolve({
                  ok: true,
                  url: `${frontendBaseUrl()}/api/health`,
                  status: 0,
                  latencyMs: 0,
                  message: "Not probed",
                  maintenance: false,
              }),
    ])

    const value: LiveHealthSnapshot = {
        ok: database.ok,
        service: "yegna-pay-backend",
        checkedAt: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        eventLoopDelayMs: Math.round(loopDelay.mean / 1e6),
        memory: {
            rssMb: mb(mem.rss),
            heapUsedMb: mb(mem.heapUsed),
            heapTotalMb: mb(mem.heapTotal),
        },
        database,
        maintenance: { enabled: maintenanceEnabled },
        frontend,
    }
    cache.set(cacheKey, { at: now, value })
    return value
}
