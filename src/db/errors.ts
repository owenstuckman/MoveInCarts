/**
 * Postgres error classification.
 *
 * Drizzle wraps driver errors in a `DrizzleQueryError` whose message is the
 * failed SQL, so the SQLSTATE lives on `.cause` — reading `.code` off the
 * error it hands you always yields `undefined`. Every check here walks the
 * cause chain instead. Getting this wrong turns an expected, recoverable
 * outcome ("that cart is already out") into an unhandled exception, which at
 * a check-out desk is a crashed page instead of a one-line message.
 */
function chain(error: unknown, maxDepth = 5): unknown[] {
  const seen: unknown[] = [];
  let current = error;

  for (let depth = 0; current && depth < maxDepth; depth++) {
    seen.push(current);
    const next = (current as { cause?: unknown }).cause;
    if (!next || seen.includes(next)) break;
    current = next;
  }

  return seen;
}

function matches(
  error: unknown,
  codes: readonly string[],
  pattern: RegExp,
): boolean {
  return chain(error).some((link) => {
    const code = (link as { code?: unknown }).code;
    if (typeof code === "string" && codes.includes(code)) return true;

    const message = link instanceof Error ? link.message : "";
    return pattern.test(message);
  });
}

/** 23505 — a unique index rejected the row. */
export function isUniqueViolation(error: unknown): boolean {
  return matches(error, ["23505"], /duplicate key value|unique constraint/i);
}

/**
 * Two instances created the same table or index at the same moment. Expected
 * on a cold start against a brand-new database, and safe to treat as success:
 * the object exists either way.
 */
export function isConcurrentDdlRace(error: unknown): boolean {
  return matches(
    error,
    // duplicate_table, duplicate_object, unique_violation on a system catalog.
    ["42P07", "42710", "23505"],
    /already exists|tuple concurrently updated|concurrently created/i,
  );
}
