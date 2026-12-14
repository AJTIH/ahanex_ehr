import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function SurgeryInfoDialog() {
  return <MasterInfoDialog title="Surgery master" whatIsIt="A surgery the clinic performs, with its four charges." whatItsFor="Surgery entry fills in these charges, and each becomes a line of the patient's bill." example={<pre>APPX  Appendectomy  5000 / 15000 / 4000 / 8000</pre>} />;
}
