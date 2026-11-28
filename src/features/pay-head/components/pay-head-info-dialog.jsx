import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function PayHeadInfoDialog() {
  return (
    <MasterInfoDialog
      title="Pay heads"
      whatIsIt="One item of pay, such as Basic + DA, House rent allowance or Hostel fee. Each pay head sits under one earn type, which says whether it is earned or deducted."
      whatItsFor="Pay lines on an employee are made of pay heads. For an earning, the checkboxes say what it counts toward under Indian labour law: wages under the Code on Wages, Provident Fund, ESI, Profession Tax, Labour Welfare Fund, tax, bonus and gratuity. No rate is stored here; a later payroll step reads these tags. A deduction head has none of them. A pay head is deactivated, not deleted."
      example={<pre className="font-mono text-xs leading-relaxed">{"Basic + DA        Fixed wages  Fixed     Wages, PF, ESI\nHRA               Earnings     Fixed     ESI\nHostel fee        Deductions   Variable  -"}</pre>}
    />
  );
}
