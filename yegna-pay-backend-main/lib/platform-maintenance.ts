import { prisma } from "./prisma.js";

const CACHE_MS = 10_000;
let cached: { enabled: boolean; at: number } | null = null;

export function clearMaintenanceCache() {
    cached = null;
}

export async function isMaintenanceModeEnabled(): Promise<boolean> {
    const now = Date.now();
    if (cached && now - cached.at < CACHE_MS) {
        return cached.enabled;
    }

    try {
        const row = await prisma.platformSetting.findUnique({
            where: { key: "maintenance_mode" },
        });
        const enabled = Boolean((row?.value as { enabled?: boolean } | null)?.enabled);
        cached = { enabled, at: now };
        return enabled;
    } catch {
        return false;
    }
}