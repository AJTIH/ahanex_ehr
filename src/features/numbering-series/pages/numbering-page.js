import Link from "next/link";
import { forbidden } from "next/navigation";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { numberingService } from "@/features/numbering-series/services/numberingService";

export const metadata = { title: "Numbering — Ahanex" };

// The number series of the clinic and their prefixes. The list is fixed by the application; only the prefix can be changed.
export default async function NumberingPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.NUMBERING.ACCESS"); // the menu itself
  let items;
  try {
    items = await numberingService.list(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canEdit = holdsAnywhere(actor, "CLINIC.NUMBERING.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/clinic" label="Back to Clinic" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Numbering</h1>
          <p className="text-sm text-muted-foreground">The letters in front of each number series. A new prefix applies only to the numbers issued from then on.</p>
        </div>
      </header>

      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Series</TableHead>
              <TableHead>Prefix</TableHead>
              <TableHead className="max-sm:hidden">Last issued</TableHead>
              <TableHead>Next number</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((s) => (
              <TableRow key={s.documentType}>
                <TableCell>
                  <div className="flex flex-col">
                    <span className="font-medium">{s.title}</span>
                    <span className="text-xs text-muted-foreground">{s.description}</span>
                  </div>
                </TableCell>
                <TableCell className="font-mono">
                  {s.prefix}
                  {!s.live && (
                    <Badge variant="outline" className="ml-2 border-transparent bg-muted font-sans text-[10px] font-normal text-muted-foreground">
                      Not in use yet
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="font-mono text-xs max-sm:hidden">{s.lastIssued ?? "—"}</TableCell>
                <TableCell className="font-mono text-xs">{s.nextNumber}</TableCell>
                <TableCell>
                  {canEdit && (
                    <Button asChild variant="ghost" size="icon-sm" aria-label={`Change the ${s.title} prefix`}>
                      <Link href={`/clinic/masters/numbering/${s.documentType}/edit`}>
                        <Pencil />
                      </Link>
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
