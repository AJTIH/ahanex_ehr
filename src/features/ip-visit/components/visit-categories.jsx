"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { setVisitCategoryAction } from "../actions/ip-visit-actions";

// Each procedure category with a switch: on = its procedures are visit types on Visit entry. The switch saves at once.
export function VisitCategories({ categories }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [pending, startTransition] = useTransition();

  function toggle(category, isActive) {
    setBusy(category.id);
    startTransition(async () => {
      try {
        await unwrapAction(setVisitCategoryAction({ categoryId: category.id, isActive }));
        notifySaved({ entity: "visit category", name: category.name, isEdit: true });
        router.refresh();
      } catch (e) {
        notifyError("Couldn't save the visit category", e?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  return (
    <Card size="sm">
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Category</TableHead>
              <TableHead>Group</TableHead>
              <TableHead className="w-32 text-right">Visit category</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {categories.length === 0 && (
              <TableRow>
                <TableCell colSpan={3} className="py-6 text-center text-muted-foreground">No procedure category yet. Add one in the Procedure masters.</TableCell>
              </TableRow>
            )}
            {categories.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">
                  {c.name} <span className="font-mono text-xs text-muted-foreground">{c.code}</span>
                </TableCell>
                <TableCell>{c.groupName}</TableCell>
                <TableCell className="text-right">
                  <Switch checked={c.isVisit} disabled={pending && busy === c.id} onCheckedChange={(on) => toggle(c, on)} aria-label={`${c.name} is a visit category`} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
