import type { IncomingMessage, Server as HttpServer } from "node:http"
import { WebSocketServer, WebSocket } from "ws"
import { isOriginAllowed } from "./cors-origins.js"
import { collectLiveHealth } from "./live-health.js"

const TICK_MS = 2000
const HEARTBEAT_MS = 15000

function originAllowed(request: IncomingMessage) {
    const origin = request.headers.origin
    return isOriginAllowed(typeof origin === "string" ? origin : undefined)
}

export function attachHealthSocket(server: HttpServer) {
    const wss = new WebSocketServer({
        server,
        path: "/ws/health",
    })
    const alive = new WeakMap<WebSocket, boolean>()
    let ticking = false

    async function broadcast() {
        if (wss.clients.size === 0 || ticking) return
        ticking = true
        try {
            const snapshot = await collectLiveHealth({ includeFrontend: true })
            const payload = JSON.stringify({ type: "health", data: snapshot })
            for (const client of wss.clients) {
                if (client.readyState === WebSocket.OPEN) client.send(payload)
            }
        } catch (error) {
            console.error("[health-socket] broadcast failed:", error)
        } finally {
            ticking = false
        }
    }

    wss.on("connection", (socket: WebSocket, request: IncomingMessage) => {
        if (!originAllowed(request)) {
            socket.close(1008, "origin not allowed")
            return
        }
        alive.set(socket, true)
        socket.on("pong", () => alive.set(socket, true))
        socket.on("close", () => alive.delete(socket))
        socket.on("error", () => socket.terminate())
        collectLiveHealth({ includeFrontend: true })
            .then((snapshot) => {
                if (socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: "health", data: snapshot }))
                }
            })
            .catch(() => {})
    })

    const tick = setInterval(() => {
        void broadcast()
    }, TICK_MS)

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
        clearInterval(tick)
        clearInterval(heartbeat)
        wss.close()
    })

    return wss
}
