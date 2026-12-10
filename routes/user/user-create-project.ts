import { Router, type NextFunction, type Request, type Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { resolveAuthenticatedUserId } from "../../lib/resolve-session-user.js";
import { normalizeProjectEligibilityDate } from "../../service/bank-features/unified-bank-check.js";
import { parseAmountTolerance } from "../../lib/payment/project-payment-config.js";
import {
    parseReceiverAccountsList,
    primaryLegacyAccountNumber,
} from "../../lib/payment/receiver-accounts.js";
import { buildErrorResponse } from "../../src/utils/error-registry.js";

const router = Router();

router.post("/", async (req: Request, res: Response, next: NextFunction) => {
    const project_name = req.body.project_name;
    const api_sec = req.body.api_sec || req.body.apiKey;
    const webcall_back = req.body.webcall_back || req.body.call_back || "";
    const project_discription = req.body.project_discription || req.body.discription || "";
    const rawEligibilityDate =
        req.body.transaction_start_date ??
        req.body.eligibility_start_date ??
        req.body.before_expires ??
        req.body.expiresDate ??
        req.body.date_expire ??
        "";
    const paymentReceiverName = req.body.paymentReceiverName || req.body.receiver_name || "";
    const receiverAccountsRaw =
        req.body.receiver_accounts ??
        (req.body.receiver_account_number || req.body.receiverAccountNumber
            ? [
                  {
                      platform: req.body.receiver_bank || "CBE",
                      account_number:
                          req.body.receiver_account_number || req.body.receiverAccountNumber,
                  },
              ]
            : undefined);
    const tolerancePlus = parseAmountTolerance(
        req.body.amount_tolerance_plus ?? req.body.amountTolerancePlus
    );
    const toleranceMinus = parseAmountTolerance(
        req.body.amount_tolerance_minus ?? req.body.amountToleranceMinus
    );
    const detailVerification =
        req.body.detail_verification !== undefined
            ? Boolean(req.body.detail_verification)
            : req.body.detailVerification !== undefined
            ? Boolean(req.body.detailVerification)
            : true;

    if (!project_name || !api_sec) {
        const errPayload = buildErrorResponse("MISSING_REQUIRED_FIELD", {
            message: "Please fill in all required credentials!",
        });
        return res.status(errPayload.status).json(errPayload);
    }

    if (!paymentReceiverName || !String(paymentReceiverName).trim()) {
        const errPayload = buildErrorResponse("MISSING_REQUIRED_FIELD", {
            message: "Payment receiver name is required.",
        });
        return res.status(errPayload.status).json(errPayload);
    }

    const accountsParsed = parseReceiverAccountsList(receiverAccountsRaw);
    if (!accountsParsed.ok) {
        const errPayload = buildErrorResponse("MISSING_REQUIRED_FIELD", {
            message: accountsParsed.message,
        });
        return res.status(errPayload.status).json(errPayload);
    }
    const legacyAccount = primaryLegacyAccountNumber(accountsParsed.accounts);

    if (!tolerancePlus.ok) {
        const errPayload = buildErrorResponse("INVALID_REQUEST", { message: tolerancePlus.message });
        return res.status(errPayload.status).json(errPayload);
    }
    if (!toleranceMinus.ok) {
        const errPayload = buildErrorResponse("INVALID_REQUEST", { message: toleranceMinus.message });
        return res.status(errPayload.status).json(errPayload);
    }

    let expiresDate: string | null = null;
    if (detailVerification) {
        const normalizedDate = normalizeProjectEligibilityDate(
            typeof rawEligibilityDate === "string" ? rawEligibilityDate : ""
        );
        if (!normalizedDate.valid) {
            const errPayload = buildErrorResponse("INVALID_DATE_RANGE", {
                message: "Invalid transaction eligibility start date. Please provide a valid date (YYYY-MM-DD).",
            });
            return res.status(errPayload.status).json(errPayload);
        }
        expiresDate = normalizedDate.normalized;
    } else if (typeof rawEligibilityDate === "string" && rawEligibilityDate.trim() !== "") {
        const normalizedDate = normalizeProjectEligibilityDate(rawEligibilityDate);
        if (normalizedDate.valid) {
            expiresDate = normalizedDate.normalized;
        }
    }

    const resolvedUserId = await resolveAuthenticatedUserId(req);

    if (!resolvedUserId) {
        const errPayload = buildErrorResponse("UNAUTHORIZED", {
            message: "Unauthorized token. Please sign in again.",
        });
        return res.status(errPayload.status).json(errPayload);
    }

    try {
        await prisma.projects.create({
            data: {
                project_name: project_name,
                api_sec_key: api_sec,
                call_back_url: webcall_back,
                project_description: project_discription,
                ProjectBalance: "0.00 ETB",
                before_expires: expiresDate,
                receiver_name: paymentReceiverName.trim(),
                receiver_accounts: accountsParsed.accounts,
                receiver_account_number: legacyAccount,
                amount_tolerance_plus: tolerancePlus.value,
                amount_tolerance_minus: toleranceMinus.value,
                detail_verification: detailVerification,
                user: {
                    connect: {
                        id: resolvedUserId,
                    },
                },
            },
        });
        return res.status(200).json({
            status: 200,
            success: true,
            message: "Project created successfully"
        });
    } catch (err: any) {
        return next(err);
    }
});

export default router;
