import { CartManager } from "@/components/CartManager";
import { LiveRefresh } from "@/components/LiveRefresh";
import { listCarts } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CartsPage() {
  const carts = await listCarts();

  return (
    <div className="space-y-5">
      <LiveRefresh />
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Carts</h1>
        <p className="text-sm text-stone-500">
          The fleet. Retiring keeps a cart&apos;s history; deleting is only
          allowed while it has none.
        </p>
      </div>
      <CartManager carts={carts} />
    </div>
  );
}
