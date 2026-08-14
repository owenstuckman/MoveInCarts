import type { Stats } from "@/lib/queries";

type Props = {
  stats: Stats;
  overdue: number;
};

/** Top-of-desk numbers: what's on the rack, what's out, what's late. */
export function StatCards({ stats, overdue }: Props) {
  const cards = [
    {
      label: "Available",
      value: stats.available,
      tone: "bg-white border-stone-200 text-stone-900",
      accent: "text-maroon-500",
    },
    {
      label: "Checked Out",
      value: stats.out,
      tone: "bg-white border-stone-200 text-stone-900",
      accent: "text-orange-vt",
    },
    {
      label: "Overdue",
      value: overdue,
      tone:
        overdue > 0
          ? "bg-red-50 border-red-300 text-red-900"
          : "bg-white border-stone-200 text-stone-900",
      accent: overdue > 0 ? "text-red-600" : "text-stone-400",
    },
    {
      label: "Total Carts",
      value: stats.total,
      tone: "bg-white border-stone-200 text-stone-900",
      accent: "text-stone-500",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {cards.map((card) => (
        <div
          key={card.label}
          className={`rounded-lg border p-4 shadow-sm ${card.tone}`}
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            {card.label}
          </div>
          <div className={`mt-1 text-3xl font-black tabular-nums ${card.accent}`}>
            {card.value}
          </div>
        </div>
      ))}
    </div>
  );
}
