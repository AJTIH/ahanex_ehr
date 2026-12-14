"use client";

import { useState } from "react";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdmissionListDialog } from "./admission-list-dialog";
import { ServiceLookup } from "./service-lookup";

// The patient number box with the desk's other way in: the admission list.
export function ServiceToolbar({ canAdd }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ServiceLookup label="Add service entry">
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          <Users /> IP admission list
        </Button>
      </ServiceLookup>
      {open && <AdmissionListDialog canAdd={canAdd} onClose={() => setOpen(false)} />}
    </>
  );
}
