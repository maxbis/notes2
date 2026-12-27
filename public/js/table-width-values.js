// Percentage-only column hints shared by paste, preview, and editing.
export function normalizeColumnWidth(value) {
    if (!/^(?:\d{1,2}(?:\.\d{1,2})?|100(?:\.0{1,2})?)%$/.test(value || '')) return null;
    const number = Number(value.slice(0, -1));
    return number > 0 && number <= 100 ? `${number}%` : null;
}
