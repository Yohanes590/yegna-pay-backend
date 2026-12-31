export function normalizeBankReceiptName(name) {
    return String(name || "")
        .toLowerCase()
        .trim()
        .replace(/\.+$/, "")
        .replace(/\s+/g, " ");
}
//# sourceMappingURL=bank-name.js.map