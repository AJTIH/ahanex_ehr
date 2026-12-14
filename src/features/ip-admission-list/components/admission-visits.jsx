"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PreviousVisits } from "@/features/ip-visit/components/previous-visits";
import { VisitForm } from "@/features/ip-visit/components/visit-form";

// The visits of the admission with their total show first; the entry form opens from "Add visit".   data: ipVisitService.byNumber()
export function AdmissionVisits({ data }) {
  const [adding, setAdding] = useState(false);
  const { admission, rights } = data;
  return (
    <div className="flex flex-col gap-3">
      {rights.add && adding && <VisitForm admission={admission} visitTypes={data.visitTypes} doctors={data.doctors} rights={{ ...rights, print: false }} today={data.today} />}
      <PreviousVisits
        admissionId={admission.id}
        days={data.days}
        rights={rights}
        asTable
        action={rights.add ? (
          <Button type="button" size="sm" variant={adding ? "outline" : "default"} aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
            {adding ? <X /> : <Plus />} {adding ? "Close entry" : "Add visit"}
          </Button>
        ) : null}
      />
    </div>
  );
}
