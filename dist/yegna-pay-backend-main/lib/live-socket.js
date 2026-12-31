import { WebSocketServer, WebSocket } from "ws";
const HEARTBEAT_MS = 15000;
const hubs = new Map();
export function getLiveHub(type) {
    return hubs.get(type);
}
export function attachLiveSocket(server, options) {
    const wss = new WebSocketServer({
        server,
        path: options.path,
    });
    const alive = new WeakMap();
    const sseWriters = new Set();
    let ticking = false;
    function send(socket, data) {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: options.type, data }));
        }
    }
    function hasClients() {
        return wss.clients.size > 0 || sseWriters.size > 0;
    }
    function push(data) {
        for (const client of wss.clients)
            send(client, data);
        for (const write of sseWriters) {
            try {
                write(data);
            }
            catch {
                sseWriters.delete(write);
            }
        }
    }
    function addSse(write) {
        sseWriters.add(write);
        return () => {
            sseWriters.delete(write);
        };
    }
    async function broadcast() {
        if (!hasClients() || ticking)
            return;
        ticking = true;
        try {
            push(await options.collect());
        }
        catch (error) {
            console.error(`[${options.type}-socket] broadcast failed:`, error);
        }
        finally {
            ticking = false;
        }
    }
    hubs.set(options.type, {
        hasClients,
        push,
        addSse,
    });
    wss.on("connection", (socket) => {
        alive.set(socket, true);
        socket.on("pong", () => alive.set(socket, true));
        socket.on("close", () => alive.delete(socket));
        socket.on("error", () => socket.terminate());
        options
            .collect()
            .then((snapshot) => send(socket, snapshot))
            .catch(() => { });
    });
    const tick = setInterval(() => {
        void broadcast();
    }, options.intervalMs);
    const heartbeat = setInterval(() => {
        for (const client of wss.clients) {
            if (alive.get(client) === false) {
                client.terminate();
                continue;
            }
            alive.set(client, false);
            client.ping();
        }
    }, HEARTBEAT_MS);
    server.on("close", () => {
        hubs.delete(options.type);
        sseWriters.clear();
        clearInterval(tick);
        clearInterval(heartbeat);
        wss.close();
    });
    return wss;
}
//# sourceMappingURL=live-socket.js.map