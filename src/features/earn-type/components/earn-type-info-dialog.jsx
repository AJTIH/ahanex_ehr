import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function EarnTypeInfoDialog() {
  return (
    <MasterInfoDialog
      title="Earn types"
      whatIsIt="A group of pay items. Each earn type is either an earning (money the employee is paid) or a deduction (money taken from the pay)."
      whatItsFor="Every pay head, such as Basic + DA, HRA or Hostel fee, belongs to one earn type, and the employee's pay lines are added up by it: earnings make the gross, deductions are the recoveries. The kind cannot change once pay heads use the earn type, and an earn type is deactivated, not deleted."
      example={<pre className="font-mono text-xs leading-relaxed">{"Fixed wages  Earning\nEarnings     Earning\nDeductions   Deduction"}</pre>}
    />
  );
}
