/**
 * Barcode scanners are configured as keyboards and often bracket their payload
 * with control or prefix characters. Everything that isn't alphanumeric is
 * dropped so a scan and a hand-typed ID normalise to the same value.
 */
export function normalizeStudentId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

/** Cart numbers are compared case-insensitively but stored as entered. */
export function normalizeCartNumber(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/**
 * Building names are typed by different staff on different desks, so they get
 * whitespace-collapsed and trimmed. Case is left alone — "O'Shaughnessy" should
 * keep its shape — but comparison elsewhere is case-insensitive. Empty means
 * unassigned, which is stored as NULL rather than "".
 */
export function normalizeBuilding(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim().replace(/\s+/g, " ");
  return value || null;
}

/** Renders 10-digit US numbers as (540) 555-0134; leaves anything else alone. */
export function formatPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return raw.trim();
}

export function isValidPhone(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("1"));
}

export type CartSpecResult = {
  numbers: string[];
  errors: string[];
};

/**
 * Expands a batch-entry string into cart numbers. Accepts comma- or
 * newline-separated entries, and numeric ranges:
 *
 *   1-50, 60, 62         -> 1 … 50, 60, 62
 *   A1-A5                -> A1 … A5   (shared alpha prefix)
 *   001-010              -> 001 … 010 (zero padding preserved)
 *
 * Duplicates within the input collapse; order of first appearance is kept.
 */
export function parseCartSpec(input: string, prefix = ""): CartSpecResult {
  const errors: string[] = [];
  const seen = new Set<string>();
  const numbers: string[] = [];
  const MAX = 2000;

  const push = (value: string) => {
    const full = `${prefix}${value}`.trim();
    if (!full || seen.has(full.toLowerCase())) return;
    seen.add(full.toLowerCase());
    numbers.push(full);
  };

  const tokens = input
    .split(/[,\n\r;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const range = token.match(/^([A-Za-z-]*)(\d+)\s*-\s*([A-Za-z-]*)(\d+)$/);

    if (range) {
      const [, startPrefix, startDigits, endPrefix, endDigits] = range;

      if (startPrefix.toLowerCase() !== endPrefix.toLowerCase() && endPrefix) {
        errors.push(`"${token}": range endpoints must share a prefix`);
        continue;
      }

      const start = Number(startDigits);
      const end = Number(endDigits);

      if (end < start) {
        errors.push(`"${token}": range runs backwards`);
        continue;
      }
      if (end - start + 1 > MAX) {
        errors.push(`"${token}": range is larger than ${MAX} carts`);
        continue;
      }

      // Preserve zero padding when the author used it ("001-010").
      const width =
        startDigits.startsWith("0") ? startDigits.length : 0;

      for (let i = start; i <= end; i++) {
        push(`${startPrefix}${String(i).padStart(width, "0")}`);
      }
      continue;
    }

    push(token);
  }

  if (numbers.length > MAX) {
    return {
      numbers: numbers.slice(0, MAX),
      errors: [...errors, `Only the first ${MAX} carts were kept.`],
    };
  }

  return { numbers, errors };
}
