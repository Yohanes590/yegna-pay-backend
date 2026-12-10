import { Router, type NextFunction, type Request, type Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { resolveAuthenticatedUserId } from "../../lib/resolve-session-user.js";
import { normalizeProjectEligibilityDate } from "../../service/bank-features/unified-bank-check.js";
import { normalizeProjectPaymentPatch } from "../../lib/payment/project-payment-config.js";
import { buildErrorResponse } from "../../src/utils/error-registry.js";

const router = Router();

router.post("/", async (req: Request, res: Response, next: NextFunction) => {
    const { updatedData, id } = req.body;
    const resolvedUserId = await resolveAuthenticatedUserId(req);

    if (!resolvedUserId) {
        const errPayload = buildErrorResponse("UNAUTHORIZED", {
            message: "Unauthorized token. Please sign in again.",
        });
        return res.status(errPayload.status).json(errPayload);
    }

    if (!updatedData || typeof updatedData !== "object") {
        const errPayload = buildErrorResponse("INVALID_REQUEST", {
            message: "Invalid update payload.",
        });
        return res.status(errPayload.status).json(errPayload);
    }

    const sanitizedUpdate = { ...updatedData };
    const candidateDate = sanitizedUpdate.transaction_start_date ?? sanitizedUpdate.before_expires;
    if (candidateDate !== undefined) {
        delete sanitizedUpdate.transaction_start_date;
        if (typeof candidateDate === "string" && candidateDate.trim() !== "") {
            const parsed = normalizeProjectEligibilityDate(candidateDate);
            if (!parsed.valid) {
                const errPayload = buildErrorResponse("INVALID_DATE_RANGE", {
                    message: "Invalid transaction eligibility start date. Please provide a valid date (YYYY-MM-DD).",
                });
                return res.status(errPayload.status).json(errPayload);
            }
            sanitizedUpdate.before_expires = parsed.normalized;
        }
    }

    if (!id || typeof id !== "string") {
        const errPayload = buildErrorResponse("MISSING_REQUIRED_FIELD", {
            message: "Project id is required.",
        });
        return res.status(errPayload.status).json(errPayload);
    }

    const paymentPatch = normalizeProjectPaymentPatch(sanitizedUpdate);
    if (!paymentPatch.ok) {
        const errPayload = buildErrorResponse("INVALID_REQUEST", {
            message: paymentPatch.message,
        });
        return res.status(errPayload.status).json(errPayload);
    }
    Object.assign(sanitizedUpdate, paymentPatch.patch);

    const touchesReceiver =
        sanitizedUpdate.receiver_name !== undefined ||
        sanitizedUpdate.receiver_account_number !== undefined ||
        sanitizedUpdate.receiver_accounts !== undefined;
    if (touchesReceiver) {
        const receiverName =
            typeof sanitizedUpdate.receiver_name === "string" ? sanitizedUpdate.receiver_name.trim() : "";
        if (!receiverName) {
            const errPayload = buildErrorResponse("MISSING_REQUIRED_FIELD", {
                message: "Receiver account name is required.",
            });
            return res.status(errPayload.status).json(errPayload);
        }
        sanitizedUpdate.receiver_name = receiverName;
        if (
            sanitizedUpdate.receiver_accounts === undefined &&
            sanitizedUpdate.receiver_account_number === undefined
        ) {
            const errPayload = buildErrorResponse("MISSING_REQUIRED_FIELD", {
                message: "Add at least one receiver bank account.",
            });
            return res.status(errPayload.status).json(errPayload);
        }
    }

    try {
        const owned = await prisma.projects.findFirst({
            where: { id, user_Id: resolvedUserId },
            select: { id: true },
        });
        if (!owned) {
            const errPayload = buildErrorResponse("PROJECT_NOT_FOUND", {
                message: "Workspace not found or you do not have permission to edit it.",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        await prisma.projects.update({
            where: { id },
            data: sanitizedUpdate,
        });
        return res.status(200).json({
            success: true,
            message: "Project successfully updated",
        });
    } catch (err: any) {
        return next(err);
    }
});

export default router;
