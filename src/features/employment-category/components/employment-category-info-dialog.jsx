import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function EmploymentCategoryInfoDialog() {
  return (
    <MasterInfoDialog
      title="Employment categories"
      whatIsIt="The kinds of employment HR Policy - TMC defines: Apprentice - NATS, Trainee, Contract, Permanent and Post-retirement contract. Each category belongs to one fixed stage and says how long one term lasts."
      whatItsFor="Every employee term (every Emp No) is filed under one category. The category decides the length of the term, when the renewal reminder appears, whether a new joiner serves probation and whether PF/ESI applies. A category cannot change its stage once employees use it, and is deactivated, not deleted."
      example={<pre className="font-mono text-xs leading-relaxed">{"Contract                  Contract         12 months  probation\nPermanent                 Permanent        no term    probation\nPost-retirement contract  Post-retirement  6 months   up to 36 months in total"}</pre>}
    />
  );
}
