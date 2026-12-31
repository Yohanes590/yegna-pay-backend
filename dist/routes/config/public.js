import { Router } from "express";
import { getBillingConfig } from "../../lib/billing-config.js";
import { listEnabledBanks } from "../../modules/verification/bank.registry.js";
import { isMaintenanceModeEnabled } from "../../lib/platform-maintenance.js";
const router = Router();
router.get("/", async (_req, res) => {
    const config = getBillingConfig();
    const banks = listEnabledBanks().map((b) => ({
        name: b.name,
        platform: b.platform,
        link_readable: b.link_readable,
    }));
    const maintenanceEnabled = await isMaintenanceModeEnabled();
    return res.status(200).json({
        status: 200,
        success: true,
        request_currency: config.costPerRequest,
        cost_per_request: config.costPerRequest,
        currency: config.currency,
        free_requests: config.freeRequests,
        banks,
        maintenance: maintenanceEnabled,
        maintenance_mode: { enabled: maintenanceEnabled },
    });
});
export default router;
//# sourceMappingURL=public.js.map