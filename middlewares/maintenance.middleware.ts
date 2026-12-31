import type { NextFunction, Request, Response } from "express";
import { isMaintenanceModeEnabled } from "../lib/platform-maintenance.js";

function normalizedPath(req: Request): string {
    return req.path.replace(/\/+$/, "") || "/";
}

function isExempt(path: string): boolean {
    if (path === "/health" || path === "/health/live" || path === "/health/stream" || path === "/ws/health") return true;
    if (path === "/dashboard/stream" || path === "/dashboard/live" || path === "/ws/dashboard") return true;
    if (path === "/api/config/public" || path === "/config/public") return true;
    if (
        path === "/api/config/blog" ||
        path === "/config/blog" ||
        path.startsWith("/api/config/blog/") ||
        path.startsWith("/config/blog/")
    ) {
        return true;
    }
    return false;
}

const MAINTENANCE_BODY = {
    success: false,
    maintenance: true,
    status: 503,
    message: "Yegna Pay is under maintenance. Please try again later.",
};

export async function maintenanceMiddleware(req: Request, res: Response, next: NextFunction) {
    const path = normalizedPath(req);
    if (isExempt(path)) {
        return next();
    }

    try {
        const enabled = await isMaintenanceModeEnabled();
        if (enabled) {
            return res.status(503).json(MAINTENANCE_BODY);
        }
    } catch {
        // If settings cannot be read, keep the API available.
    }

    return next();
}