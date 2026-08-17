import { CartManager } from "@/components/CartManager";
import { LiveRefresh } from "@/components/LiveRefresh";
import { listBuildings, listCarts } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CartsPage() {
  const [carts, buildings] = await Promise.all([listCarts(), listBuildings()]);

  return (
    <div className="space-y-5">
      <LiveRefresh />
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Carts</h1>
        <p className="text-sm text-stone-500">
          The fleet. Tag each cart with the building it&apos;s staged at.
          Retiring keeps a cart&apos;s history; deleting is only allowed while
          it has none.
        </p>
      </div>
      <CartManager carts={carts} buildings={buildings} />
    </div>
  );
}
