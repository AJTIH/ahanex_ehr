"use client";

import { useState } from "react";
import Link from "next/link";
import { ClipboardList, PackagePlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { paths } from "../constants/purchase-constants";
import { PoStatusBadge } from "./po-status-badge";

// The purchase orders that can still be received (issued and partly received), like the billing desk's "Pending requests". "Use" opens the
// receipt desk against that order: the page then loads the order with what is still to receive on each line (nothing is saved here).
//   orders: goodsReceiptService.formOptions().openOrders    currentPoId: the order being received now, or null
export function PendingOrders({ orders, currentPoId = null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <ClipboardList /> Pending purchase orders
        <Badge variant={orders.length > 0 ? "default" : "secondary"}>{orders.length}</Badge>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Pending purchase orders</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col divide-y">
            {orders.length === 0 && <p className="text-sm text-muted-foreground">No purchase orders are waiting for goods.</p>}
            {orders.map((o) => (
              <div key={o.id} className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-medium">{o.poNo}</span>
                    <PoStatusBadge status={o.status} />
                  </p>
                  <p className="text-muted-foreground">
                    {o.supplierName} · {o.departmentName} · ordered {o.poDate} · {o.outstanding} still to receive
                  </p>
                </div>
                <Button asChild size="sm" variant="outline" disabled={o.id === currentPoId}>
                  <Link href={`${paths.newReceipt}?po=${o.id}`} aria-label={`Use ${o.poNo}`} aria-disabled={o.id === currentPoId || undefined}>
                    <PackagePlus /> {o.id === currentPoId ? "In use" : "Use"}
                  </Link>
                </Button>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
