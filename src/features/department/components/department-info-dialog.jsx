import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function DepartmentInfoDialog() {
  return (
    <MasterInfoDialog
      title="Departments"
      whatIsIt="A unit of an organization that owns people, work and budgets, such as Human Resources or Maintenance. A department can sit under a parent department to show the reporting hierarchy."
      whatItsFor="Tasks, role scopes and reports are grouped by department. A department belongs to one organization of the campus and never moves to another. It is deactivated, not deleted, so records that point to it keep their history; a department with active sub-departments cannot be deactivated until they are moved or deactivated."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"HR     Human Resources         (parent: —)\nHR-REC Recruitment             (parent: HR)\nMAINT  Maintenance & Engineering (parent: —)"}
        </pre>
      }
    />
  );
}
