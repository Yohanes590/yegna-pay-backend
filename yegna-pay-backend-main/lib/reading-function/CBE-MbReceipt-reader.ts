import * as cheerio from "cheerio";
import { fetchHtmlViaBrowser } from "../../modules/verification/readers/web.reader.js";
import { CBE_MBRECEIPT_HOST } from "../cbe-receipt-hosts.js";

export interface CbeMbReceiptData {
    payer: string;
    receiver: string;
    paymentDateTime: string;
    referenceNo: string;
    transferredAmount: string;
    totalAmountDebited: string;
}

const MB_RECEIPT_LABELS: Record<string, RegExp[]> = {
    payer: [/^payer$/i, /^payer name$/i],
    receiver: [/^receiver$/i, /^beneficiary$/i, /^receiver name$/i],
    paymentDateTime: [/^payment date\s*&\s*time$/i, /^payment date$/i, /^transaction date$/i],
    referenceNo: [/^reference no\.?\s*\(vat invoice no\)$/i, /^reference no\.?$/i, /^reference$/i],
    transferredAmount: [/^transferred amount$/i, /^amount$/i],
    totalAmountDebited: [/^total amount debited/i],
};

function normalizeLabel(raw: string): string {
    return raw.replace(/\s+/g, " ").trim();
}

function isAccountLine(line: string): boolean {
    return /^account\s*:?\s*$/i.test(line) || /^account\s*:/i.test(line);
}

/**
 * Parses mbreciept viewer text whether labels are on their own line or inline with values.
 */
export function extractCbeMbReceiptFromText(rawText: string): Partial<CbeMbReceiptData> {
    const out: Partial<CbeMbReceiptData> = {};

    const lines = rawText
        .replace(/\r/g, "")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? "";

        for (const [field, patterns] of Object.entries(MB_RECEIPT_LABELS)) {
            if (out[field as keyof CbeMbReceiptData]) continue;

            const inline = line.match(/^([^:]+):\s*(.+)$/);
            if (inline) {
                const label = normalizeLabel(inline[1] ?? "");
                const value = (inline[2] ?? "").trim();
                if (patterns.some((p) => p.test(label)) && value && !isAccountLine(value)) {
                    out[field as keyof CbeMbReceiptData] = value;
                    continue;
                }
            }

            const labelOnly = normalizeLabel(line.replace(/:$/, ""));
            if (patterns.some((p) => p.test(labelOnly))) {
                let j = i + 1;
                while (j < lines.length && (lines[j] === ":" || lines[j] === "")) j++;
                const candidate = lines[j];
                if (candidate && !isAccountLine(candidate) && !Object.values(MB_RECEIPT_LABELS).flat().some((p) => p.test(candidate.replace(/:$/, "")))) {
                    out[field as keyof CbeMbReceiptData] = candidate;
                    i = j;
                }
            }
        }
    }

    if (!out.referenceNo) {
        const ref = rawText.match(/reference no\.?\s*\(vat invoice no\)\s*[:]\s*([A-Z0-9]+)/i);
        if (ref?.[1]) out.referenceNo = ref[1].trim();
    }
    if (!out.transferredAmount) {
        const amt = rawText.match(/transferred amount\s*[:]\s*([0-9,]+(?:\.[0-9]{1,2})?\s*(?:ETB|Birr)?)/i);
        if (amt?.[1]) out.transferredAmount = amt[1].trim();
    }
    if (!out.paymentDateTime) {
        const dt = rawText.match(
            /payment date\s*&\s*time\s*[:]\s*(.+?)(?=\s+reference no\.|\s+reason\s*\/|$)/is
        );
        if (dt?.[1]) out.paymentDateTime = dt[1].replace(/\s+/g, " ").trim();
    }

    const singleLine = !rawText.includes("\n");
    if (singleLine) {
        if (!out.payer) {
            const inlinePayer = rawText.match(/payer\s*:\s*(.+?)(?=\s+account\s*:)/i);
            if (inlinePayer?.[1]) out.payer = inlinePayer[1].replace(/\s+/g, " ").trim();
        }
        if (!out.receiver) {
            const inlineReceiver = rawText.match(/receiver\s*:\s*(.+?)(?=\s+account\s*:)/i);
            if (inlineReceiver?.[1]) out.receiver = inlineReceiver[1].replace(/\s+/g, " ").trim();
        }
    }

    return out;
}

export function parseCbeMbReceiptHtml(html: string): CbeMbReceiptData {
    const $ = cheerio.load(html);
    $("script, style, noscript").remove();

    const kv: Record<string, string> = {};
    $("table tr").each((_, row) => {
        const cells = $(row).find("td, th");
        if (cells.length < 2) return;
        const key = cells.eq(0).text().replace(/\s+/g, " ").trim().toLowerCase();
        let value = cells.eq(1).text().trim();
        if (cells.length >= 3 && cells.eq(1).text().trim() === ":") {
            value = cells.eq(2).text().trim();
        }
        if (key && value && !isAccountLine(key)) kv[key] = value;
    });

    const blockText = $("body")
        .find("p, div, span, li, td, th, h1, h2, h3, h4, label")
        .toArray()
        .map((el) => $(el).text().trim())
        .filter(Boolean)
        .join("\n");

    const flat = blockText.includes("\n")
        ? blockText
        : $("body").text().replace(/\s+/g, " ").trim();
    if (/loading receipt/i.test(flat) && flat.length < 400) {
        throw new Error("Mbreciept page did not finish loading receipt content.");
    }

    const fromText = extractCbeMbReceiptFromText(blockText || flat);

    const payer =
        kv["payer"] ||
        fromText.payer ||
        "Unknown";

    const receiver =
        kv["receiver"] ||
        kv["beneficiary name"] ||
        fromText.receiver ||
        "Unknown";

    const paymentDateTime =
        kv["payment date & time"] ||
        kv["payment date"] ||
        fromText.paymentDateTime ||
        "N/A";

    const referenceNo =
        kv["reference no. (vat invoice no)"] ||
        kv["reference no"] ||
        fromText.referenceNo ||
        "N/A";

    const transferredAmount =
        kv["transferred amount"] ||
        fromText.transferredAmount ||
        "0.00 ETB";

    const totalAmountDebited =
        kv["total amount debited"] ||
        fromText.totalAmountDebited ||
        transferredAmount;

    return {
        payer,
        receiver,
        paymentDateTime,
        referenceNo,
        transferredAmount,
        totalAmountDebited,
    };
}

/** Mbreciept hosts a Nuxt SPA — render with a headless browser, then parse HTML. */
export async function readCbeMbReceiptPage(receiptUrl: string): Promise<CbeMbReceiptData> {
    const html = await fetchHtmlViaBrowser(receiptUrl, CBE_MBRECEIPT_HOST);
    return parseCbeMbReceiptHtml(html);
}