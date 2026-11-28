import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { hasPermission } from "@/lib/auth/authorization";
import { SENSITIVE_ADMIN_ROLES } from "@/constants/permission-catalogue";
import { documentAccessService } from "@/features/document/services/documentAccessService";
import { DocumentRightsTable } from "../components/document-rights-table";

export const metadata = { title: "Document rights — Ahanex" };

export default async function DocumentAccessPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "DOC.RIGHTS.ACCESS");
  const query = await searchParams;
  const result = await documentAccessService.listUsers(actor, query);
  const canSwitchWhatsapp = (actor.campusWideRoleCodes ?? []).some((code) => SENSITIVE_ADMIN_ROLES.includes(String(code).toUpperCase()));

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <BackButton href="/doc" label="Back to Doc" />
            <CardTitle>Document rights</CardTitle>
          </div>
          <CardDescription>
            Everything is off until you switch it on. Only a Super Administrator or Administrator can allow WhatsApp sending. Administrators can always view, print, download and e-mail.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <DocumentRightsTable items={result.items} canManage={hasPermission(actor, "DOC.RIGHTS.MANAGE")} canSwitchWhatsapp={canSwitchWhatsapp} />
          <Pager basePath="/doc/access" params={{ q: result.q }} page={result.page} pageSize={result.pageSize} total={result.total} noun="users" />
        </CardContent>
      </Card>
    </div>
  );
}
