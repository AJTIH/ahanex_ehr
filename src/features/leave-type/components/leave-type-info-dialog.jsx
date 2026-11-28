import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { YEAR_BASIS, YEAR_BASIS_CHOICES } from "@/features/leave-balance/constants/leave-balance-constants";

const COMMON_DATE = YEAR_BASIS_CHOICES.find((choice) => choice.value === YEAR_BASIS.COMMON_DATE);
const SERVICE_YEAR = YEAR_BASIS_CHOICES.find((choice) => choice.value === YEAR_BASIS.SERVICE_YEAR);

export function LeaveTypeInfoDialog() {
  return (
    <MasterInfoDialog
      title="Leave types"
      whatIsIt="The list of leave kinds the hospital recognises: Casual, Annual, Sick, Maternity, Conference and so on. Each one says whether it is paid, whether half a day can be taken, whether it counts toward the five days of work that earn a weekly off, who may take it (anyone, women only, men only, doctors only), and how many days each kind of employee gets (the Entitlements button). Year basis says when the unused leave of this type lapses: on one common date for everyone, or on each person's own service year. Two more switches tune the leave day limits: Exempt from the day limits (the type is not counted by the rules on the longest stretch, the Director's days and the leave window) and Always needs the Director. Three attendance sheet codes say what a day of this leave shows on the attendance sheets (for example CL, HCL, HDCL); an empty code shows the leave type's own code."
      whatItsFor="Leave balances, leave applications, attendance and payroll read this list instead of having the rules written into the program. When the HR policy changes, a person here edits the days or the switches and the change applies from then on. A leave type that is no longer used is deactivated, not deleted, so past records keep their meaning; its entitlements are kept. Year basis is what lets the system lapse unused leave on the right date for each person."
      example={
        <div className="flex flex-col gap-2">
          <pre className="font-mono text-xs leading-relaxed">{"CL   Casual     paid   half day   12 days a year, monthly, lapses at year end\nAL   Annual     paid   half day   12 days after 12 months, up to 24 kept\nML   Maternity  paid   Women only 180 days per occasion\nCNFL Conference paid   Doctors only 7 days a year"}</pre>
          <p>
            <span className="font-medium">{COMMON_DATE.label}.</span> {COMMON_DATE.description} {COMMON_DATE.example}
          </p>
          <p>
            <span className="font-medium">{SERVICE_YEAR.label}.</span> {SERVICE_YEAR.description} {SERVICE_YEAR.example}
          </p>
        </div>
      }
    />
  );
}
