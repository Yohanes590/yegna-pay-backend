import { Router, type Request, type Response, type NextFunction } from "express";
import { prisma } from "../../lib/prisma.js";
import { buildErrorResponse } from "../../src/utils/error-registry.js";
import {
    buildVerifiedSuccessPayload,
    findExistingBankTransaction,
    mapTransactionToVerifyData,
} from "../../lib/payment/verified-replay.js";
import { upsertPaymentLifecycle } from "../../lib/payment/lifecycle.js";

const router = Router();

function extractApiKey(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith("Bearer ")) {
        return authHeader.split(" ")[1]?.trim() || null;
    }
    const xApi = req.headers["x-api-key"];
    if (typeof xApi === "string" && xApi.trim()) {
        return xApi.trim();
    }
    return null;
}

router.get("/:transactionId", async (req: Request, res: Response, next: NextFunction) => {
    try {
        const apiKey = extractApiKey(req);
        if (!apiKey) {
            const errPayload = buildErrorResponse("UNAUTHORIZED", {
                message: "Missing API key.",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        const project = await prisma.projects.findFirst({
            where: { api_sec_key: apiKey },
            select: { id: true, project_name: true },
        });

        if (!project) {
            const errPayload = buildErrorResponse("PROJECT_NOT_FOUND", {
                message: "Associated project not found for the provided API key.",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        const transactionId = decodeURIComponent(String(req.params.transactionId || "").trim());
        if (!transactionId) {
            const errPayload = buildErrorResponse("MISSING_REQUIRED_FIELD", {
                message: "transactionId is required.",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        const tx = await findExistingBankTransaction(transactionId);
        if (!tx || tx.projectId !== project.id) {
            const lifecycle = await prisma.paymentLifecycle.findUnique({
                where: {
                    project_id_transaction_id: {
                        project_id: project.id,
                        transaction_id: transactionId,
                    },
                },
            });

            if (lifecycle) {
                return res.status(200).json({
                    status: 200,
                    success: lifecycle.state === "SUCCESS",
                    transaction_status:
                        lifecycle.state === "SUCCESS"
                            ? "VERIFIED"
                            : lifecycle.state === "PROCESSING"
                            ? "PROCESSING"
                            : "FAILED",
                    message: `Payment lifecycle state: ${lifecycle.state}`,
                    data: {
                        transaction_id: transactionId,
                        lifecycle_state: lifecycle.state,
                        updated_at: lifecycle.updated_at,
                    },
                });
            }

            const errPayload = buildErrorResponse("PAYMENT_NOT_FOUND", {
                message: "No verification record found for this transaction ID.",
                transaction_status: "NOT_FOUND",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        const data = mapTransactionToVerifyData(tx);
        await upsertPaymentLifecycle(project.id, tx.transaction_id, "SUCCESS", {
            source: "status_poll",
        });

        const body = buildVerifiedSuccessPayload(
            "Transaction verified",
            data as Record<string, unknown>
        );
        return res.status(200).json(body);
    } catch (error) {
        return next(error);
    }
});

export default router;