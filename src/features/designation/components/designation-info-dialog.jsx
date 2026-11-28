import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function DesignationInfoDialog() {
  return (
    <MasterInfoDialog
      title="Designations"
      whatIsIt="A job title an employee can hold, such as Staff Nurse, Technician or Manager. Each designation belongs to one organization of the campus."
      whatItsFor="Employee records, reporting lines and reports use designations to say what someone's role is. The code is generated automatically and never changes. A designation is deactivated, not deleted, so records that point to it keep their history."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"DSG0001  Manager\nDSG0002  Staff Nurse\nDSG0003  Maintenance Technician"}
        </pre>
      }
    />
  );
}
