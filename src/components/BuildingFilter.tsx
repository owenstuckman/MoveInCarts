import Link from "next/link";

/**
 * Building selector, rendered as links rather than a form control.
 *
 * The choice lives in the URL so it survives `LiveRefresh`'s `router.refresh()`
 * every 15 seconds, comes back on a reload, and can be bookmarked — a desk that
 * only ever works one hall opens its own link and never touches this again.
 * A client-side toggle would be reset by the poll.
 */
export function BuildingFilter({
  buildings,
  active,
  basePath,
}: {
  buildings: string[];
  active?: string;
  basePath: string;
}) {
  if (buildings.length === 0) return null;

  const href = (building?: string) =>
    building
      ? `${basePath}?building=${encodeURIComponent(building)}`
      : basePath;

  const options: Array<{ key: string; label: string; value?: string }> = [
    { key: "__all", label: "All buildings" },
    ...buildings.map((building) => ({
      key: building,
      label: building,
      value: building,
    })),
  ];

  return (
    <nav
      aria-label="Filter by building"
      className="flex flex-wrap items-center gap-2 no-print"
    >
      <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">
        Building
      </span>
      {options.map((option) => {
        const selected = (option.value ?? "") === (active ?? "");
        return (
          <Link
            key={option.key}
            href={href(option.value)}
            aria-current={selected ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm font-semibold transition ${
              selected
                ? "border-maroon-500 bg-maroon-500 text-white"
                : "border-stone-300 bg-white text-stone-600 hover:border-maroon-500 hover:text-maroon-500"
            }`}
          >
            {option.label}
          </Link>
        );
      })}
    </nav>
  );
}
