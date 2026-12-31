import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";

// Rows live in VerificationIdempotency so the unique index on idempotency_key enforces one use per receipt.
const RECEIPT_KEY_PREFIX = "receipt-ref:";
const PERMANENT_MS = 100 * 365 * 24 * 60 * 60 * 1000;
const CLAIMED = "RECEIPT_CLAIMED";
const USED = "RECEIPT_USED";

export function normalizeReceiptReference(raw: unknown): string {
    const cleaned = String(raw ?? "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
    if (!cleaned || cleaned === "NA" || cleaned.length < 6) return "";
    return cleaned;
}

function receiptKey(reference: string) {
    return `${RECEIPT_KEY_PREFIX}${reference}`;
}

export type ReceiptClaim =
    | { ok: true; key: string | null }
    | { ok: false; reference: string; transactionId: string; projectId: string };

/**
 * Atomically reserves the bank's own receipt reference so the same payment
 * cannot be verified again through a different link or ID format.
 */
export async function claimReceiptReference(params: {
    reference: unknown;
    projectId: string;
    transactionId: string;
}): Promise<ReceiptClaim> {
    const reference = normalizeReceiptReference(params.reference);
    if (!reference) return { ok: true, key: null };
    const key = receiptKey(reference);

    const purchased = await prisma.revenue.findUnique({ where: { id: reference }, select: { id: true } });
    if (purchased) {
        return { ok: false, reference, transactionId: purchased.id, projectId: "" };
    }

    try {
        await prisma.verificationIdempotency.create({
            data: {
                idempotency_key: key,
                project_id: params.projectId,
                transaction_id: params.transactionId,
                state: CLAIMED,
                expires_at: new Date(Date.now() + PERMANENT_MS),
            },
        });
        return { ok: true, key };
    } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
            throw error;
        }
    }

    const existing = await prisma.verificationIdempotency.findUnique({
        where: { idempotency_key: key },
    });
    return {
        ok: false,
        reference,
        transactionId: existing?.transaction_id || params.transactionId,
        projectId: existing?.project_id || "",
    };
}

export async function isReceiptReferenceClaimed(raw: unknown): Promise<boolean> {
    const reference = normalizeReceiptReference(raw);
    if (!reference) return false;
    const row = await prisma.verificationIdempotency.findUnique({
        where: { idempotency_key: receiptKey(reference) },
        select: { id: true },
    });
    return Boolean(row);
}

export async function markReceiptReferenceUsed(key: string | null) {
    if (!key) return;
    await prisma.verificationIdempotency.updateMany({
        where: { idempotency_key: key },
        data: { state: USED },
    });
}

export async function releaseReceiptReference(key: string | null) {
    if (!key) return;
    await prisma.verificationIdempotency.deleteMany({
        where: { idempotency_key: key, state: CLAIMED },
    });
}

/** Every spelling a merchant might send for one CBE/BOA/Awash reference. */
export function transactionIdVariants(...ids: unknown[]): string[] {
    const out = new Set<string>();
    for (const id of ids) {
        const raw = String(id ?? "").trim();
        if (!raw) continue;
        out.add(raw);
        out.add(raw.toUpperCase());
        out.add(`?id=${raw}`);
        out.add(`?trx=${raw}`);
    }
    return Array.from(out);
}
