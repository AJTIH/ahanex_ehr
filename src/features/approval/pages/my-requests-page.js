import { Card, CardContent } from "@/components/ui/card";
import { Pager } from "@/components/common/pager";
import { requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { approvalService } from "@/features/approval/services/approvalService";
import { ApprovalsNav, RequestsList } from "../components/approvals-centre";

export const metadata = { title: "My requests — Ahanex" };

// Everything the signed-in user sent for approval, in any state. `createMyRequestsPage("/hr/approvals")` mounts it at /hr/approvals/my-requests.
export function createMyRequestsPage(basePath) {
  return async function MyRequestsPage({ searchParams }) {
    const actor = await requireUser();
    const params = (await searchParams) ?? {};
    const result = await approvalService.myRequests(actor, { page: parsePage(params.page), pageSize: 25 });
    const path = `${basePath}/my-requests`;
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">My requests</h1>
          <p className="text-sm text-muted-foreground">Everything you sent for approval, in any state. Open one to follow it or take it back.</p>
        </div>
        <ApprovalsNav basePath={basePath} current={path} />
        <Card>
          <CardContent className="flex flex-col gap-3">
            <RequestsList items={result.items} basePath={basePath} tab="mine" empty={["You have not sent anything for approval", "Requests you send show here with where they stand."]} />
            <Pager basePath={path} params={{}} page={result.page} pageSize={result.pageSize} total={result.total} noun="requests" />
          </CardContent>
        </Card>
      </div>
    );
  };
}

export default createMyRequestsPage("/approvals");
