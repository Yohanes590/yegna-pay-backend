import type { Server as HttpServer } from "node:http"
import { collectLiveHealth } from "./live-health.js"
import { collectLiveDashboard } from "./live-dashboard.js"
import { attachLiveSocket } from "./live-socket.js"

export function attachHealthSocket(server: HttpServer) {
    attachLiveSocket(server, {
        path: "/ws/health",
        type: "health",
        intervalMs: 10000,
        collect: () => collectLiveHealth({ includeFrontend: true }),
    })
}

export function attachDashboardSocket(server: HttpServer) {
    attachLiveSocket(server, {
        path: "/ws/dashboard",
        type: "dashboard",
        intervalMs: 90000,
        collect: () => collectLiveDashboard(),
    })
}
