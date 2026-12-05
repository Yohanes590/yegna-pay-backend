import type { IncomingMessage, Server as HttpServer } from "node:http"
import { WebSocketServer, WebSocket } from "ws"
import { isOriginAllowed } from "./cors-origins.js"

const HEARTBEAT_MS = 15000

type LiveHub = {
    hasClients: () => boolean
    push: (data: unknown) => void
}

const hubs = new Map<string, LiveHub>()

export function getLiveHub(type: string) {
    return hubs.get(type)
}

function originAllowed(request: IncomingMessage) {
    const origin = request.headers.origin
    return isOriginAllowed(typeof origin === "string" ? origin : undefined)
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
    let ticking = false

    function send(socket: WebSocket, data: unknown) {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: options.type, data }))
        }
    }

    function push(data: unknown) {
        for (const client of wss.clients) send(client, data)
    }

    async function broadcast() {
        if (wss.clients.size === 0 || ticking) return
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
        hasClients: () => wss.clients.size > 0,
        push,
    })

    wss.on("connection", (socket: WebSocket, request: IncomingMessage) => {
        if (!originAllowed(request)) {
            socket.close(1008, "origin not allowed")
            return
        }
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
        clearInterval(tick)
        clearInterval(heartbeat)
        wss.close()
    })

    return wss
}
