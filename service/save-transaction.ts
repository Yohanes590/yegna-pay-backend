import { prisma } from "../lib/prisma.js";
import { Prisma } from "@prisma/client";
import { noteDashboardPayment } from "../lib/live-dashboard.js";

export interface SaveTransactionResult {
    message: string;
    success: boolean;
    isDuplicate?: boolean;
    isDatabaseError?: boolean;
    errorKey?: string;
}

function isTransactionUniqueConstraint(error: Prisma.PrismaClientKnownRequestError): boolean {
    const target = error.meta?.target;
    if (Array.isArray(target)) {
        return target.some((item) => String(item).toLowerCase().includes("transaction_id"));
    }
    if (typeof target === "string") {
        return target.toLowerCase().includes("transaction_id");
    }
    // Prisma PostgreSQL adapter may omit meta.target or put constraint name in message
    const msg = (error.message || "").toLowerCase();
    return msg.includes("transaction_id");
}

export async function SaveTransactionData(
    transactionData: any,
    projectID: string
): Promise<SaveTransactionResult> {
    try {
        const created = await prisma.transaction.create({
            data: {
                transaction_amount: transactionData.transaction_amount,
                transaction_id: String(transactionData.transaction_id),
                method: transactionData.method,
                transaction_status: transactionData.transaction_status || transactionData.status || "verified",
                from: transactionData.from || "Unknown Payer",
                to: transactionData.to,
                currency: transactionData.currency || "ETB",
                risk_score: transactionData.risk_score,
                projectId: projectID,
            },
            select: {
                transaction_id: true,
                transaction_amount: true,
                transaction_status: true,
                risk_score: true,
                created_at: true,
                projects: {
                    select: {
                        project_name: true,
                        user: { select: { full_name: true } },
                    },
                },
            },
        });
        noteDashboardPayment({
            transaction_id: created.transaction_id,
            amount: Number(created.transaction_amount),
            status: created.transaction_status,
            risk_score: created.risk_score,
            merchant: created.projects?.user?.full_name || "",
            project: created.projects?.project_name || "",
            created_at: created.created_at,
        });

        return { message: "success", success: true };
    } catch (error: any) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            if (isTransactionUniqueConstraint(error)) {
                return {
                    message: "This transaction has already been verified",
                    success: false,
                    isDuplicate: true,
                    errorKey: "DUPLICATE_TRANSACTION",
                };
            }
        }

        console.error("[SaveTransactionData Error]", error?.stack || error?.message || error);
        return {
            message: "Internal Server Error",
            success: false,
            isDatabaseError: true,
            errorKey: "DATABASE_ERROR",
        };
    }
}
