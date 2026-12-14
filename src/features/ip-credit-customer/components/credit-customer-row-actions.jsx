"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MoreHorizontal, Pencil, Power, PowerOff } from "lucide-react";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { setCreditCustomerActiveAction } from "../actions/credit-customer-actions";

export function CreditCustomerRowActions({ customer }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function setActive(isActive) {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(setCreditCustomerActiveAction(customer.id, isActive));
        setConfirm(false);
        if (isActive) notifySaved({ entity: "credit customer", name: customer.name, isEdit: true });
        else notifyDeleted({ entity: "credit customer", name: customer.name, verb: "deactivated" });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't change the credit customer", message);
      }
    });
  }

  return (
    <div className="flex justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Actions for credit customer ${customer.code}`} disabled={pending}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/settings/ip/credit-customers/${customer.id}/edit`}>
              <PendingLinkIcon icon={Pencil} /> Edit
            </Link>
          </DropdownMenuItem>
          {customer.isActive ? (
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirm(true)}>
              <PowerOff /> Deactivate
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => setActive(true)}>
              <Power /> Activate
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirm} onOpenChange={(open) => !pending && setConfirm(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate {customer.name}?</AlertDialogTitle>
            <AlertDialogDescription>It can no longer be chosen in Discharge billing. Bills already on credit to it stay as they are.</AlertDialogDescription>
          </AlertDialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                setActive(false);
              }}
            >
              {pending ? "Saving..." : "Deactivate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
