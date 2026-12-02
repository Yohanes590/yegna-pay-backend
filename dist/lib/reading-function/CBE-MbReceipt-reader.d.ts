export interface CbeMbReceiptData {
    payer: string;
    receiver: string;
    paymentDateTime: string;
    referenceNo: string;
    transferredAmount: string;
    totalAmountDebited: string;
}
/**
 * Parses mbreciept viewer text whether labels are on their own line or inline with values.
 */
export declare function extractCbeMbReceiptFromText(rawText: string): Partial<CbeMbReceiptData>;
export declare function parseCbeMbReceiptHtml(html: string): CbeMbReceiptData;
/** Mbreciept hosts a Nuxt SPA — render with a headless browser, then parse HTML. */
export declare function readCbeMbReceiptPage(receiptUrl: string): Promise<CbeMbReceiptData>;
//# sourceMappingURL=CBE-MbReceipt-reader.d.ts.map