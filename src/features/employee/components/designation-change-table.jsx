"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ChangeDesignationDialog } from "./change-designation-dialog";

const HIDE_BELOW = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden" };

// The Change designation list: one page of active employees (the SERVER pages and filters it) with a "Change designation" button on each row.
// `canEdit` only decides whether the button is shown; the server checks the right and the employee's data scope again.
export function DesignationChangeTable({ items, designations, canEdit, emptyMessage = "No employee matches the search or filters." }) {
  return (
    <div id="designation-change-table" className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Emp No</TableHead>
            <TableHead>Name</TableHead>
            <TableHead className={HIDE_BELOW.lg}>Organization</TableHead>
            <TableHead className={HIDE_BELOW.md}>Department</TableHead>
            <TableHead>Designation</TableHead>
            <TableHead className={HIDE_BELOW.sm}>Since</TableHead>
            <TableHead><span className="block text-right">Action</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">{emptyMessage}</TableCell>
            </TableRow>
          ) : (
            items.map((e) => (
              <TableRow key={e.id}>
                <TableCell><span className="font-mono text-xs">{e.employee_no}</span></TableCell>
                <TableCell><span className="font-medium">{e.full_name}</span></TableCell>
                <TableCell className={HIDE_BELOW.lg}>{e.organization_name}</TableCell>
                <TableCell className={HIDE_BELOW.md}>{e.department_name ?? "—"}</TableCell>
                <TableCell>{e.designation_name ?? "—"}</TableCell>
                <TableCell className={HIDE_BELOW.sm}><span className="font-mono text-xs">{e.effective_from ?? "—"}</span></TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-2">
                    {canEdit ? <ChangeDesignationDialog employee={e} designations={designations} /> : <span className="text-xs text-muted-foreground">View only</span>}
                    <Button asChild variant="ghost" size="icon-sm" aria-label={`Open ${e.full_name}`}>
                      <Link href={`/hr/employees/${e.id}/edit`}>
                        <Pencil />
                      </Link>
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
