import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function AttendanceRuleInfoDialog() {
  return (
    <MasterInfoDialog
      title="Attendance rules"
      whatIsIt="The late-coming and early-going policy as numbers: how many minutes of grace an employee has each day and each month, what a late beyond the grace costs, how an early going and a missed punch are treated, and how the punches of a day are read (double taps, the search window around a shift). There is one default rule for everyone; an organization can have its own."
      whatItsFor="The attendance screens read these numbers instead of having the policy written into the program, so HR can change it without a release. The worked examples under the form use the same calculation as an employee's own attendance screen, so what you see in an example is what an employee gets."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"Shift 09:00-17:00, grace 30 a day and 90 a month.\n\nIn 09:20  -> late 20 min, within grace.\nIn 09:35  -> late 35 min: over the daily limit,\n             late without valid reason, half-day deduction.\nOut 16:40 -> early going 20 min, half-day deduction."}
        </pre>
      }
    />
  );
}
