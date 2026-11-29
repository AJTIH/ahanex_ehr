import { MasterInfoDialog } from "@/components/common/master-info-dialog";

// master: an entry of CLINIC_MASTERS.
export function ClinicMasterInfoDialog({ master }) {
  return (
    <MasterInfoDialog
      title={master.title}
      whatIsIt={master.info.whatIsIt}
      whatItsFor={master.info.whatItsFor}
      example={<pre className="font-mono text-xs leading-relaxed">{master.info.example}</pre>}
    />
  );
}
