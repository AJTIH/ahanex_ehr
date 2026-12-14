import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function CreditCustomerInfoDialog() {
  return <MasterInfoDialog title="Credit customers" whatIsIt="An insurance company or a corporate whose patients' discharge bills are settled later." whatItsFor="Discharge billing asks for the credit customer when the bill is put on credit. The unpaid amount then waits in IP receipt collection." example={<pre>{"STAR  Star Health Insurance  (Insurance)\nTCS   Tata Consultancy        (Corporate)"}</pre>} />;
}
