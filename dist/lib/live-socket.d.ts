import type { Server as HttpServer } from "node:http";
import { WebSocket } from "ws";
type SseWriter = (data: unknown) => void;
type LiveHub = {
    hasClients: () => boolean;
    push: (data: unknown) => void;
    addSse: (write: SseWriter) => () => void;
};
export declare function getLiveHub(type: string): LiveHub | undefined;
export declare function attachLiveSocket(server: HttpServer, options: {
    path: string;
    type: string;
    intervalMs: number;
    collect: () => Promise<unknown>;
}): import("ws").Server<typeof WebSocket, typeof import("node:http").IncomingMessage>;
export {};
//# sourceMappingURL=live-socket.d.ts.map