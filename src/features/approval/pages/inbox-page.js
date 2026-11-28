import { requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { approvalService } from "@/features/approval/services/approvalService";
import { ApprovalsCentre, ApprovalsNav } from "../components/approvals-centre";

export const metadata = { title: "Approvals — Ahanex" };

// The approvals centre, the same in every module: `createInboxPage("/hr/approvals")` is the page mounted at that path. Everything on it is the
// signed-in user's own (their assignments and the requests they sent), so the page needs no right of its own; every request is checked again
// when it is opened.
export function createInboxPage(basePath) {
  return async function InboxPage({ searchParams }) {
    const actor = await requireUser();
    const params = (await searchParams) ?? {};
    const centre = await approvalService.centre(actor, { tab: typeof params.tab === "string" ? params.tab : "waiting", page: parsePage(params.page), pageSize: 25 });
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">Approvals</h1>
          <p className="text-sm text-muted-foreground">
            Requests waiting for your decision. Open one to check it and its history, then approve, review, return it for correction or reject it. Anything you sent that
            was returned to you is under Returned to me.
          </p>
        </div>
        <ApprovalsNav basePath={basePath} current={basePath} />
        <ApprovalsCentre basePath={basePath} centre={centre} />
      </div>
    );
  };
}

export default createInboxPage("/approvals");
