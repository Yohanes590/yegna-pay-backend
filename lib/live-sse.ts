import type { Express, Request, Response } from "express"
import { collectLiveDashboard } from "./live-dashboard.js"
import { collectLiveHealth } from "./live-health.js"
import { getLiveHub } from "./live-socket.js"

export function allowLiveCors(res: Response) {
    res.setHeader("Access-Control-Allow-Origin", "*")
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS")
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Cache-Control, Accept")
}

function attachSse(app: Express, path: string, type: string, collect: () => Promise<unknown>) {
    app.options(path, (_req: Request, res: Response) => {
        allowLiveCors(res)
        res.status(204).end()
    })
    app.get(path, async (req: Request, res: Response) => {
        allowLiveCors(res)
        res.status(200)
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8")
        res.setHeader("Cache-Control", "no-cache, no-transform")
        res.setHeader("Connection", "keep-alive")
        res.setHeader("X-Accel-Buffering", "no")
        if (typeof res.flushHeaders === "function") res.flushHeaders()

        let closed = false
        const write = (data: unknown) => {
            if (closed || res.writableEnded) return
            res.write(`data: ${JSON.stringify({ type, data })}\n\n`)
        }
        const unsub = getLiveHub(type)?.addSse(write)
        const heartbeat = setInterval(() => {
            if (closed || res.writableEnded) return
            res.write(`: ping\n\n`)
        }, 15000)

        const shutdown = () => {
            if (closed) return
            closed = true
            clearInterval(heartbeat)
            unsub?.()
        }
        req.on("close", shutdown)
        res.on("close", shutdown)

        try {
            write(await collect())
        } catch (error) {
            console.error(`[${type}-sse] snapshot failed:`, error)
        }
    })
}

export function attachLiveHttpStreams(app: Express) {
    attachSse(app, "/health/stream", "health", () => collectLiveHealth({ includeFrontend: true }))
    attachSse(app, "/dashboard/stream", "dashboard", () => collectLiveDashboard())

    app.options("/health/live", (_req: Request, res: Response) => {
        allowLiveCors(res)
        res.status(204).end()
    })
    app.get("/health/live", async (_req: Request, res: Response) => {
        allowLiveCors(res)
        try {
            res.status(200).json(await collectLiveHealth({ includeFrontend: true }))
        } catch {
            res.status(200).json({ ok: false, service: "yegna-pay-backend" })
        }
    })

    app.options("/dashboard/live", (_req: Request, res: Response) => {
        allowLiveCors(res)
        res.status(204).end()
    })
    app.get("/dashboard/live", async (_req: Request, res: Response) => {
        allowLiveCors(res)
        try {
            res.status(200).json(await collectLiveDashboard())
        } catch {
            res.status(200).json({ ok: false })
        }
    })
}
