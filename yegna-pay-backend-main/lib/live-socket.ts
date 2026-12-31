import type { Server as HttpServer } from "node:http"
import { WebSocketServer, WebSocket } from "ws"

const HEARTBEAT_MS = 15000

type SseWriter = (data: unknown) => void

type LiveHub = {
    hasClients: () => boolean
    push: (data: unknown) => void
    addSse: (write: SseWriter) => () => void
}

const hubs = new Map<string, LiveHub>()

export function getLiveHub(type: string) {
    return hubs.get(type)
}

export function attachLiveSocket(
    server: HttpServer,
    options: {
        path: string
        type: string
        intervalMs: number
        collect: () => Promise<unknown>
    }
) {
    const wss = new WebSocketServer({
        server,
        path: options.path,
    })
    const alive = new WeakMap<WebSocket, boolean>()
    const sseWriters = new Set<SseWriter>()
    let ticking = false

    function send(socket: WebSocket, data: unknown) {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: options.type, data }))
        }
    }

    function hasClients() {
        return wss.clients.size > 0 || sseWriters.size > 0
    }

    function push(data: unknown) {
        for (const client of wss.clients) send(client, data)
        for (const write of sseWriters) {
            try {
                write(data)
            } catch {
                sseWriters.delete(write)
            }
        }
    }

    function addSse(write: SseWriter) {
        sseWriters.add(write)
        return () => {
            sseWriters.delete(write)
        }
    }

    async function broadcast() {
        if (!hasClients() || ticking) return
        ticking = true
        try {
            push(await options.collect())
        } catch (error) {
            console.error(`[${options.type}-socket] broadcast failed:`, error)
        } finally {
            ticking = false
        }
    }

    hubs.set(options.type, {
        hasClients,
        push,
        addSse,
    })

    wss.on("connection", (socket: WebSocket) => {
        alive.set(socket, true)
        socket.on("pong", () => alive.set(socket, true))
        socket.on("close", () => alive.delete(socket))
        socket.on("error", () => socket.terminate())
        options
            .collect()
            .then((snapshot) => send(socket, snapshot))
            .catch(() => {})
    })

    const tick = setInterval(() => {
        void broadcast()
    }, options.intervalMs)

    const heartbeat = setInterval(() => {
        for (const client of wss.clients) {
            if (alive.get(client) === false) {
                client.terminate()
                continue
            }
            alive.set(client, false)
            client.ping()
        }
    }, HEARTBEAT_MS)

    server.on("close", () => {
        hubs.delete(options.type)
        sseWriters.clear()
        clearInterval(tick)
        clearInterval(heartbeat)
        wss.close()
    })

    return wss
}
