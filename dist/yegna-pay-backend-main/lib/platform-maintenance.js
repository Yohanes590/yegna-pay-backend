import { prisma } from "./prisma.js";
const CACHE_MS = 10_000;
let cached = null;
export function clearMaintenanceCache() {
    cached = null;
}
export async function isMaintenanceModeEnabled() {
    const now = Date.now();
    if (cached && now - cached.at < CACHE_MS) {
        return cached.enabled;
    }
    try {
        const row = await prisma.platformSetting.findUnique({
            where: { key: "maintenance_mode" },
        });
        const enabled = Boolean(row?.value?.enabled);
        cached = { enabled, at: now };
        return enabled;
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=platform-maintenance.js.map