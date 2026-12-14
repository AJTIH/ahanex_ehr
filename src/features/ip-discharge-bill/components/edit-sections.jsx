"use client";

import { createContext, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// The billing sections that can still be changed before the bill is made. Each opens the section's own entry screen (add, edit, cancel) in a window.
//   sections: [{ key, label, node }]  node = the entry component, already loaded on the server
const Ctx = createContext(null);

export function SectionEditProvider({ sections, children }) {
  const router = useRouter();
  const [open, setOpen] = useState(null);
  const current = sections.find((s) => s.key === open);
  return (
    <Ctx.Provider value={{ sections, open: setOpen }}>
      {children}
      <Dialog
        open={Boolean(current)}
        onOpenChange={(o) => {
          if (!o) {
            setOpen(null);
            router.refresh(); // the new totals show at once
          }
        }}
      >
        <DialogContent className="flex max-h-[90vh] flex-col gap-3 overflow-hidden sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{current?.label}</DialogTitle>
            <DialogDescription>Changes are saved as you enter them. Close the window to see the new totals.</DialogDescription>
          </DialogHeader>
          <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-px">{current?.node}</div>
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}

// The line kinds of the part bill and the section that edits each. Room rent is finished at the discharge entry: no section.
const SECTION_OF = { service: "service", visit: "visit", surgery: "surgery", investigation: "investigation", medicine: "medicine" };

// Opens a section's window; `sectionFor(kind)` is the section key the user can edit for a line kind, or null.
export function useSectionEdit() {
  const ctx = useContext(Ctx);
  if (!ctx) return { sectionFor: () => null, open: () => {}, sections: [] };
  return { ...ctx, sectionFor: (kind) => (ctx.sections.some((s) => s.key === SECTION_OF[kind]) ? SECTION_OF[kind] : null) };
}
