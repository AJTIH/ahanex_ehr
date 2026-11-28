import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/common/pager";
import { requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { delegationService } from "@/features/approval/services/delegationService";
import { DelegationsBoard } from "../components/delegations-board";

export const metadata = { title: "Approval delegations — Ahanex" };

const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// Hand your approvals to someone else while you are away. Anyone who approves can open it (their own hand-overs); an administrator sees all.
export default async function DelegationsPage({ searchParams }) {
  const actor = await requireUser();
  const params = (await searchParams) ?? {};
  const [result, people] = await Promise.all([delegationService.list(actor, { page: parsePage(params.page), pageSize: 25 }), delegationService.people(actor)]);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to approvals">
          <Link href="/approvals">
            <ArrowLeft />
          </Link>
        </Button>
        <h1 className="sr-only">Approval delegations</h1>
      </header>
      <Card>
        <CardHeader>
          <CardTitle>
            <span className="font-heading text-2xl font-bold tracking-tight">Approval delegations</span>
          </CardTitle>
          <CardDescription>Hand your approvals to someone else for a period.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <DelegationsBoard result={result} people={people} today={campusToday()} />
          <Pager basePath="/approval-delegations" params={{}} page={result.page} pageSize={result.pageSize} total={result.total} noun="hand-overs" />
        </CardContent>
      </Card>
    </div>
  );
}
