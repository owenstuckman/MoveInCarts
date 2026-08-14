import type { Metadata } from "next";
import Link from "next/link";

import "./globals.css";

export const metadata: Metadata = {
  title: "Hokie Cart Check-Out",
  description: "Move-in cart checkout and return tracking for Virginia Tech.",
};

const NAV = [
  { href: "/", label: "Check-Out Desk" },
  { href: "/carts", label: "Carts" },
  { href: "/transactions", label: "Transactions" },
];

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <header className="bg-maroon-500 text-white no-print">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-3 px-4 py-3">
            <Link href="/" className="flex items-center gap-3">
              <span
                aria-hidden
                className="flex h-9 w-9 items-center justify-center rounded bg-orange-vt text-lg font-black text-maroon-700"
              >
                VT
              </span>
              <span className="text-lg font-bold tracking-tight">
                Hokie Cart Check-Out
              </span>
            </Link>

            <nav className="flex gap-1 text-sm font-medium">
              {NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded px-3 py-2 text-maroon-50 transition hover:bg-maroon-600 hover:text-white"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>

        <footer className="mx-auto max-w-7xl px-4 pb-8 pt-4 text-xs text-stone-500 no-print">
          Virginia Tech Housing &amp; Residence Life · move-in cart tracking
        </footer>
      </body>
    </html>
  );
}
