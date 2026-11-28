import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function EmployeeInfoDialog() {
  return (
    <MasterInfoDialog
      title="Employees"
      whatIsIt="The people who work for the organizations of the campus: who they are, their employee number, and their department and designation. An employee is not a login account; the two are kept apart."
      whatItsFor="Other modules name people from this list, for example the custodians of a document. The number is generated when the employee is added and can be changed to the number HR already uses. A change of department or designation is kept as history, and a person who leaves is marked as left, never deleted."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"EMP0001  [name]  Administration   Manager     Active\nEMP0002  [name]  Human Resources  Executive   Left"}
        </pre>
      }
    />
  );
}
