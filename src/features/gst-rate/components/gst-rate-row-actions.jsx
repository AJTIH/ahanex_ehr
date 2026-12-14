"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { DeactivateButton } from "@/features/procedure/components/deactivate-button";
import { deactivateGstRateAction } from "../actions/gst-rate-actions";
import { GST_RATES_PATH } from "../constants/gst-rate-constants";
import { gstRateLabel } from "../rules/gst-rate-rules";

// The pencil (edit or view) and the red bin (deactivate) at the end of a row. Deactivating only stops new receipts using the rate.
export function GstRateRowActions({ row, canEdit }) {
  const label = `GST ${gstRateLabel(row.rate)}`;
  return (
    <div className="flex justify-end gap-1">
      <Button asChild variant="ghost" size="icon-sm" aria-label={`${canEdit ? "Edit" : "View"} ${label}`}>
        <Link href={`${GST_RATES_PATH}/${row.id}/edit`}>
          <PendingLinkIcon icon={Pencil} />
        </Link>
      </Button>
      {canEdit && row.isActive && <DeactivateButton id={row.id} name={label} entity="GST rate" action={deactivateGstRateAction} />}
    </div>
  );
}
