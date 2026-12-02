import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { prisma } from "../../lib/prisma.js";
import { ProjectAPIKey } from "../../service/ProjectAPICheck.js";
import { enqueueWebhook } from "../../service/webhook-outbox.js";
import {
    claimIdempotencyProcessing,
    completeIdempotency,
    getCompletedIdempotency,
    releaseIdempotency,
    resolveIdempotencyKey,
} from "../../lib/payment/idempotency.js";
import { upsertPaymentLifecycle } from "../../lib/payment/lifecycle.js";
import {
    buildVerifiedSuccessPayload,
    findExistingBankTransaction,
    mapTransactionToVerifyData,
} from "../../lib/payment/verified-replay.js";
import { TransactionLogSaved } from "../../service/transaction-services/transaction-log.js";
import { TransactionIDCheck } from "../../service/transaction-services/transaction-id-check.js";
import { UserRequestAmount, deductUserRequestCredit } from "../../lib/request-checker.js";
import { UserIdFinder } from "../../lib/user-id-picker.js";
import { resolveBankAndTransaction, tryResolveExplicitBank } from "../../lib/bank-resolver.js";
import {
    ALLOWED_RECEIPT_IMAGE_MIMES,
    MAX_RECEIPT_IMAGE_BYTES,
    extractQrContentFromImage,
} from "../../lib/qr-extractor.js";
import { persistQrReceiptImageAttempt } from "../../service/qr-image-service.js";
import {
    fetchAndNormalizeBankReceipt,
    verifyAndSaveBankTransaction,
} from "../../service/bank-features/unified-bank-check.js";
import { AppError } from "../../src/utils/app-error.js";
import { buildErrorResponse } from "../../src/utils/error-registry.js";
import { createNotification } from "../../lib/notification-service.js";

const router = Router();

const receiptUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_RECEIPT_IMAGE_BYTES,
        files: 1,
    },
    fileFilter: (_req, file, cb) => {
        if (!ALLOWED_RECEIPT_IMAGE_MIMES.has((file.mimetype || "").toLowerCase())) {
            cb(
                new AppError("INVALID_RECEIPT_IMAGE", {
                    message: "Unsupported image format. Please upload a PNG, JPG, or JPEG receipt image.",
                })
            );
            return;
        }
        cb(null, true);
    },
});

function handleOptionalReceiptUpload(req: Request, res: Response, next: NextFunction) {
    if (!req.is("multipart/form-data")) {
        return next();
    }

    receiptUpload.single("receipt_image")(req, res, (err: any) => {
        if (err) {
            if (err instanceof AppError) {
                return next(err);
            }
            const message =
                err?.code === "LIMIT_FILE_SIZE"
                    ? "Uploaded receipt image exceeds the 5MB size limit."
                    : err?.code === "LIMIT_UNEXPECTED_FILE"
                    ? 'Unexpected file field. Please upload the receipt image using the "receipt_image" field.'
                    : "Invalid receipt image upload.";
            return next(new AppError("INVALID_RECEIPT_IMAGE", { message, cause: err }));
        }
        return next();
    });
}

router.post("/", handleOptionalReceiptUpload, async (req: Request, res: Response, next: NextFunction) => {
    // 1. Guard against missing or empty payloads (allow multipart when fields/file were parsed)
    const hasBody = Boolean(req.body && typeof req.body === "object" && Object.keys(req.body).length > 0);
    if (!hasBody && !req.file) {
        const errPayload = buildErrorResponse("INVALID_REQUEST", {
            message: "Request body is missing or empty. Please provide a valid JSON body or multipart form data.",
        });
        return res.status(errPayload.status).json(errPayload);
    }

    // 2. Extract authorization header or API key
    const authHeader = req.headers.authorization;
    const APIkey = authHeader?.startsWith("Bearer ")
        ? authHeader.split(" ")[1]
        : (authHeader || req.body?.api_key || (req.headers["x-api-key"] as string));

    // 3. Safely extract body fields
    const {
        price_amount,
        full_name = "",
        platform: rawPlatform,
        transaction_id: rawTransactionId,
        transaction_url: rawTransactionUrl,
        currency = "ETB",
    } = req.body || {};

    // 4. Validate price_amount
    if (
        price_amount === undefined ||
        price_amount === null ||
        price_amount === "" ||
        isNaN(Number(price_amount)) ||
        Number(price_amount) <= 0
    ) {
        const errPayload = buildErrorResponse("INVALID_AMOUNT", {
            message: "Missing or invalid required field: price_amount. Must be a positive number.",
        });
        return res.status(errPayload.status).json(errPayload);
    }

    const recordQrAttempt = async (attempt: {
        projectId?: string | null;
        status: "VERIFIED" | "FAILED";
        bankName: string;
        extractedTransactionId?: string | null;
        qrContent?: string | null;
        transactionAmount?: number | null;
        currency?: string;
        receiptDate?: string | null;
        failureReason?: string | null;
        verifiedAt?: Date | null;
    }) => {
        if (!req.file) return null;
        try {
            let resolvedProjectId = attempt.projectId || null;
            if (!resolvedProjectId && APIkey && typeof APIkey === "string" && APIkey.trim() !== "") {
                const proj = await prisma.projects.findFirst({
                    where: { api_sec_key: APIkey },
                    select: { id: true },
                });
                resolvedProjectId = proj?.id || null;
            }
            if (!resolvedProjectId) return null;

            return await persistQrReceiptImageAttempt({
                file: req.file,
                projectId: resolvedProjectId,
                status: attempt.status,
                bankName: attempt.bankName,
                extractedTransactionId: attempt.extractedTransactionId ?? null,
                qrContent: attempt.qrContent ?? null,
                transactionAmount: attempt.transactionAmount ?? null,
                currency: attempt.currency || "ETB",
                receiptDate: attempt.receiptDate ?? null,
                failureReason: attempt.failureReason ?? null,
                verifiedAt: attempt.verifiedAt ?? null,
            });
        } catch (err: any) {
            console.error("Failed to record QR receipt image attempt:", err?.message || err);
            return null;
        }
    };

    const inferredPreBank =
        tryResolveExplicitBank(typeof currency === "string" ? currency : "") ||
        tryResolveExplicitBank(typeof rawPlatform === "string" ? rawPlatform : "") ||
        "UNKNOWN";

    try {
        // 4b. Option B: If a receipt_image file was uploaded, decode its QR code and use it as transaction_id
        let effectiveTransactionId = rawTransactionId;
        let effectiveTransactionUrl = rawTransactionUrl;

        if (req.file) {
            const qrResult = await extractQrContentFromImage(req.file.buffer, req.file.mimetype);
            if (!qrResult.ok) {
                await recordQrAttempt({
                    status: "FAILED",
                    bankName: inferredPreBank,
                    transactionAmount: Number(price_amount),
                    failureReason: qrResult.message,
                });
                const isImageValidation =
                    qrResult.message.includes("empty") ||
                    qrResult.message.includes("5MB") ||
                    qrResult.message.includes("Unsupported") ||
                    qrResult.message.includes("corrupted");
                const errPayload = buildErrorResponse(
                    isImageValidation ? "INVALID_RECEIPT_IMAGE" : "QR_CODE_NOT_FOUND",
                    { message: qrResult.message }
                );
                return res.status(errPayload.status).json(errPayload);
            }
            effectiveTransactionId = qrResult.content;
            effectiveTransactionUrl = undefined;
        }

        // 5. Resolve target bank, validate domain if a URL was provided, and extract clean transaction ID
        const resolvedBank = resolveBankAndTransaction({
            platform: rawPlatform,
            currency,
            rawTransactionId: effectiveTransactionId,
            rawTransactionUrl: effectiveTransactionUrl,
        });

        if (!resolvedBank.ok) {
            if (req.file) {
                await recordQrAttempt({
                    status: "FAILED",
                    bankName: inferredPreBank,
                    qrContent: typeof effectiveTransactionId === "string" ? effectiveTransactionId : null,
                    transactionAmount: Number(price_amount),
                    failureReason: resolvedBank.message,
                });
            }
            const isMissingField = resolvedBank.message.startsWith("Missing required field");
            const errPayload = buildErrorResponse(
                isMissingField ? "MISSING_REQUIRED_FIELD" : "INVALID_PLATFORM_OR_URL",
                { message: resolvedBank.message }
            );
            return res.status(errPayload.status).json(errPayload);
        }

        const {
            bankCode: finalPlatform,
            bankConfig,
            transactionId: finalTransactionId,
            transactionUrl: finalTransactionUrl,
            storedCurrency,
        } = resolvedBank;

        // 6. Validate API Key
        if (!APIkey || typeof APIkey !== "string" || APIkey.trim() === "") {
            const errPayload = buildErrorResponse("UNAUTHORIZED", {
                message: "UNAUTHORIZED ACCESS! Missing API Key.",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        const APICheck = await ProjectAPIKey(APIkey);
        if (!APICheck.success) {
            const errPayload = buildErrorResponse("UNAUTHORIZED", {
                message: APICheck.message || "Invalid API Key.",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        const userStatusCheck = await prisma.projects.findFirst({
            where: { api_sec_key: APIkey },
            include: { user: true },
        });

        if (!userStatusCheck) {
            const errPayload = buildErrorResponse("PROJECT_NOT_FOUND", {
                message: "Associated project not found for the provided API key.",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        if (userStatusCheck.user?.account_status !== "active") {
            const errPayload = buildErrorResponse("ACCOUNT_BANNED", {
                message: "This account has been banned. Please contact support.",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        // Preliminary duplicate check (DB unique constraint on Transaction.transaction_id enforces concurrency safety)
        const transactionIdChecker = await TransactionIDCheck(finalTransactionId);
        if (transactionIdChecker.status === false) {
            const existingTx = await findExistingBankTransaction(finalTransactionId);
            if (existingTx && existingTx.projectId === userStatusCheck.id) {
                const replayData = mapTransactionToVerifyData(existingTx);
                const replayBody = buildVerifiedSuccessPayload(
                    "Transaction already verified (idempotent replay)",
                    replayData as Record<string, unknown>
                );
                const replayKey = resolveIdempotencyKey(
                    req,
                    userStatusCheck.id,
                    finalTransactionId,
                    price_amount
                );
                await completeIdempotency(replayKey, 200, replayBody as Record<string, unknown>);
                await upsertPaymentLifecycle(userStatusCheck.id, finalTransactionId, "SUCCESS", {
                    replay: true,
                });
                return res.status(200).json(replayBody);
            }

            const LoggedData = {
                transaction_id: finalTransactionId,
                event: "DUPLICATED TRANSACTION ID",
                message: "Duplicated transaction ID Detected",
                transaction_status: "failed",
                transaction_bank: finalPlatform,
            };

            await TransactionLogSaved(LoggedData);
            if (userStatusCheck?.user?.id) {
                await createNotification({
                    userId: userStatusCheck.user.id,
                    type: "security",
                    title: "Duplicate Transaction Detected",
                    description: `Transaction ID "${finalTransactionId}" on ${finalPlatform} has already been verified and was rejected.`,
                    longDetails: `Transaction ID: ${finalTransactionId}\nBank Platform: ${finalPlatform}\nProject: ${userStatusCheck.project_name}\nStatus: REJECTED\nReason: Duplicate transaction ID replay detected. This transaction was previously verified and cannot be reused.`,
                });
            }
            await recordQrAttempt({
                projectId: userStatusCheck.id,
                status: "FAILED",
                bankName: finalPlatform,
                extractedTransactionId: finalTransactionId,
                qrContent: typeof effectiveTransactionId === "string" ? effectiveTransactionId : null,
                transactionAmount: Number(price_amount),
                currency: storedCurrency,
                failureReason: "This transaction has already been verified",
            });
            const errPayload = buildErrorResponse("DUPLICATE_TRANSACTION", {
                transaction_status: "FAILED",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        // 7. Check user request quota
        const userIdExtractor: any = await UserIdFinder(APIkey);
        if (!userIdExtractor || !userIdExtractor.data) {
            await recordQrAttempt({
                projectId: userStatusCheck.id,
                status: "FAILED",
                bankName: finalPlatform,
                extractedTransactionId: finalTransactionId,
                qrContent: typeof effectiveTransactionId === "string" ? effectiveTransactionId : null,
                transactionAmount: Number(price_amount),
                currency: storedCurrency,
                failureReason: "User ID not found",
            });
            const errPayload = buildErrorResponse("PROJECT_NOT_FOUND", {
                status: 400,
                message: "User ID not found",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        const userReqAmount = await UserRequestAmount(userIdExtractor.data);
        if (!userReqAmount.success) {
            await recordQrAttempt({
                projectId: userStatusCheck.id,
                status: "FAILED",
                bankName: finalPlatform,
                extractedTransactionId: finalTransactionId,
                qrContent: typeof effectiveTransactionId === "string" ? effectiveTransactionId : null,
                transactionAmount: Number(price_amount),
                currency: storedCurrency,
                failureReason: userReqAmount.message || "Insufficient request quota.",
            });
            const errPayload = buildErrorResponse("INSUFFICIENT_QUOTA", {
                message: userReqAmount.message || "Insufficient verification quota",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        const idempotencyKey = resolveIdempotencyKey(
            req,
            userStatusCheck.id,
            finalTransactionId,
            price_amount
        );
        const cachedIdempotency = await getCompletedIdempotency(idempotencyKey);
        if (cachedIdempotency) {
            return res.status(cachedIdempotency.http_status).json(cachedIdempotency.response_body);
        }

        const idempotencyClaim = await claimIdempotencyProcessing({
            idempotencyKey,
            projectId: userStatusCheck.id,
            transactionId: finalTransactionId,
        });
        if (idempotencyClaim === "in_progress") {
            const errPayload = buildErrorResponse("PAYMENT_IN_PROGRESS", {
                transaction_status: "PROCESSING",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        let idempotencyActive = true;
        let idempotencyCompleted = false;
        await upsertPaymentLifecycle(userStatusCheck.id, finalTransactionId, "PROCESSING");

        try {
        // 8. Fetch and validate the receipt via the selected bank's reading function
        const receiptOutcome = await fetchAndNormalizeBankReceipt(
            finalPlatform,
            bankConfig,
            finalTransactionId,
            finalTransactionUrl || undefined
        );

        if (!receiptOutcome.ok) {
            await recordQrAttempt({
                projectId: userStatusCheck.id,
                status: "FAILED",
                bankName: finalPlatform,
                extractedTransactionId: finalTransactionId,
                qrContent: typeof effectiveTransactionId === "string" ? effectiveTransactionId : null,
                transactionAmount: Number(price_amount),
                currency: storedCurrency,
                failureReason: receiptOutcome.message,
            });
            const errPayload = buildErrorResponse("BANK_RECEIPT_FETCH_FAILED", {
                message: receiptOutcome.message,
                transaction_status: receiptOutcome.transaction_status,
            });
            return res.status(errPayload.status).json(errPayload);
        }

        // 9. Verify recipient, amount, date restriction, and persist transaction atomically (unique constraint prevents concurrent duplicates)
        const verificationMode =
            userStatusCheck.detail_verification === false ? "payment_only" : "detailed";

        const verificationResponse = await verifyAndSaveBankTransaction({
            bankCode: finalPlatform,
            receipt: receiptOutcome.receipt,
            expectedReceiverName: userStatusCheck.receiver_name,
            requestedPriceAmount: price_amount,
            projectDateRestriction: userStatusCheck.before_expires,
            transactionId: finalTransactionId,
            projectId: userStatusCheck.id,
            currency: storedCurrency,
            verificationMode,
        });

        if (!verificationResponse.success) {
            if (verificationResponse.isDuplicate) {
                const existingTx = await findExistingBankTransaction(finalTransactionId);
                if (existingTx && existingTx.projectId === userStatusCheck.id) {
                    const replayData = mapTransactionToVerifyData(existingTx);
                    const replayBody = buildVerifiedSuccessPayload(
                        "Transaction already verified (concurrent idempotent replay)",
                        replayData as Record<string, unknown>
                    );
                    await completeIdempotency(idempotencyKey, 200, replayBody as Record<string, unknown>);
                    idempotencyCompleted = true;
                    await upsertPaymentLifecycle(userStatusCheck.id, finalTransactionId, "SUCCESS", {
                        replay: true,
                        concurrent: true,
                    });
                    return res.status(200).json(replayBody);
                }

                await TransactionLogSaved({
                    transaction_id: finalTransactionId,
                    event: "DUPLICATED TRANSACTION ID",
                    message: "Concurrent duplicate transaction ID blocked",
                    transaction_status: "failed",
                    transaction_bank: finalPlatform,
                });
                if (userStatusCheck?.user?.id) {
                    await createNotification({
                        userId: userStatusCheck.user.id,
                        type: "security",
                        title: "Duplicate Transaction Detected",
                        description: `Transaction ID "${finalTransactionId}" on ${finalPlatform} has already been verified and was rejected.`,
                        longDetails: `Transaction ID: ${finalTransactionId}\nBank Platform: ${finalPlatform}\nProject: ${userStatusCheck.project_name}\nStatus: REJECTED\nReason: Duplicate transaction ID replay detected.`,
                    });
                }
            }

            await recordQrAttempt({
                projectId: userStatusCheck.id,
                status: "FAILED",
                bankName: finalPlatform,
                extractedTransactionId: finalTransactionId,
                qrContent: typeof effectiveTransactionId === "string" ? effectiveTransactionId : null,
                transactionAmount: Number(price_amount),
                currency: storedCurrency,
                receiptDate: receiptOutcome.receipt.paymentDateTime || null,
                failureReason: verificationResponse.message,
            });

            const errPayload = buildErrorResponse(
                verificationResponse.errorKey || "VERIFICATION_FAILED",
                {
                    status: verificationResponse.httpStatus,
                    message: verificationResponse.message,
                    transaction_status: verificationResponse.status || "FAILED",
                }
            );
            return res.status(errPayload.status).json(errPayload);
        }

        const deductResult = await deductUserRequestCredit(userIdExtractor.data);
        if (!deductResult.success) {
            await recordQrAttempt({
                projectId: userStatusCheck.id,
                status: "FAILED",
                bankName: finalPlatform,
                extractedTransactionId: finalTransactionId,
                qrContent: typeof effectiveTransactionId === "string" ? effectiveTransactionId : null,
                transactionAmount: Number(price_amount),
                currency: storedCurrency,
                receiptDate: receiptOutcome.receipt.paymentDateTime || null,
                failureReason: deductResult.message || "Insufficient verification quota.",
            });
            const errPayload = buildErrorResponse("INSUFFICIENT_QUOTA", {
                message: deductResult.message || "Insufficient verification quota.",
                transaction_status: "FAILED",
            });
            return res.status(errPayload.status).json(errPayload);
        }

        let receiptImageUrl: string | undefined;
        let responseData = verificationResponse.data;

        if (req.file) {
            const savedQrImage = await recordQrAttempt({
                projectId: userStatusCheck.id,
                status: "VERIFIED",
                bankName: finalPlatform,
                extractedTransactionId: finalTransactionId,
                qrContent: typeof effectiveTransactionId === "string" ? effectiveTransactionId : null,
                transactionAmount:
                    verificationResponse.data?.transaction_amount ?? Number(price_amount),
                currency: storedCurrency,
                receiptDate: receiptOutcome.receipt.paymentDateTime || null,
                verifiedAt: new Date(),
            });
            if (savedQrImage?.imageUrl) {
                receiptImageUrl = savedQrImage.imageUrl;
                responseData = {
                    ...(verificationResponse.data || {}),
                    receipt_image_url: receiptImageUrl,
                };
            }
        }

        const webhook = userStatusCheck.call_back_url;
        if (webhook) {
            await enqueueWebhook(userStatusCheck.id, webhook, responseData as Record<string, unknown>);
        }

        await TransactionLogSaved({
            transaction_id: finalTransactionId,
            event: "TRANSACTION COMPLETED!",
            message: receiptImageUrl
                ? `Transaction created successfully [receipt_image: ${receiptImageUrl}]`
                : "Transaction created successfully",
            transaction_status: "success",
            transaction_bank: finalPlatform,
        });

        const successBody = {
            status: 200,
            success: true,
            transaction_status: "VERIFIED",
            message: verificationResponse.message,
            ...(receiptImageUrl ? { receipt_image_url: receiptImageUrl } : {}),
            data: responseData,
        };

        await completeIdempotency(idempotencyKey, 200, successBody as Record<string, unknown>);
        idempotencyCompleted = true;
        await upsertPaymentLifecycle(userStatusCheck.id, finalTransactionId, "SUCCESS");

        return res.status(200).json(successBody);
        } finally {
            if (idempotencyActive && !idempotencyCompleted) {
                await releaseIdempotency(idempotencyKey);
                await upsertPaymentLifecycle(userStatusCheck.id, finalTransactionId, "FAILED").catch(
                    () => undefined
                );
            }
        }
    } catch (error: any) {
        return next(error);
    }
});

export default router;
