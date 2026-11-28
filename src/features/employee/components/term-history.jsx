import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";

const CLOSED_LABELS = { RENEWED: "Renewed", CONVERTED: "Converted to permanent", COMPLETED: "Completed" };

// Every Emp No of one employment, oldest first. Each Emp No has its own file; the link opens it.
export function TermHistory({ terms, currentId }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Terms of this employment</CardTitle>
        <CardDescription>One row per Emp No. A new Emp No starts at a renewal, a conversion or a change of stage.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Emp No</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="max-sm:hidden">Stage</TableHead>
                <TableHead>From</TableHead>
                <TableHead>To</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {terms.map((term) => (
                <TableRow key={term.id} className={Number(term.id) === Number(currentId) ? "bg-muted/40" : undefined}>
                  <TableCell className="font-mono text-xs">
                    {Number(term.id) === Number(currentId) ? term.employee_no : <Link href={`/hr/employees/${term.id}/edit`} className="text-primary underline-offset-2 hover:underline">{term.employee_no}</Link>}
                  </TableCell>
                  <TableCell>{term.category_name}</TableCell>
                  <TableCell className="max-sm:hidden">{STAGE_LABELS[term.stage]}</TableCell>
                  <TableCell className="font-mono text-xs">{term.term_start}</TableCell>
                  <TableCell className="font-mono text-xs">{term.term_end ?? "No end date"}</TableCell>
                  <TableCell>
                    {term.status === "ACTIVE" ? (
                      <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Current</Badge>
                    ) : (
                      <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">{term.status === "CLOSED" ? (CLOSED_LABELS[term.closed_reason] ?? "Closed") : "Left"}</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
