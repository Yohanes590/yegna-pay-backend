export function normalizeBankReceiptName(name?: string | null): string {
    return String(name || "")
        .toLowerCase()
        .trim()
        .replace(/\.+$/, "")
        .replace(/\s+/g, " ");
}