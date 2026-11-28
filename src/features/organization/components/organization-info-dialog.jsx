import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function OrganizationInfoDialog() {
  return (
    <MasterInfoDialog
      title="Organizations"
      whatIsIt="One of the eight bodies that make up the campus, such as the hospital, a college or the clinic. Departments and designations are created inside an organization."
      whatItsFor="Access is scoped by organization, so a role can be limited to one of them. The set is fixed by the business: you can rename an organization or deactivate it, but not add or delete one. The code never changes."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"HOS  Hospital\nDEN  Dental College\nNUR  Nursing College"}
        </pre>
      }
    />
  );
}

export function CampusInfoDialog() {
  return (
    <MasterInfoDialog
      title="Campus"
      whatIsIt="The single campus that holds all eight organizations. There is only one, so it cannot be added or deleted."
      whatItsFor="Its name appears across the application. Its time zone is the default for dates and times shown to people; the system stores every time in UTC regardless."
      example={<pre className="font-mono text-xs leading-relaxed">{"Main Campus\nAsia/Kolkata"}</pre>}
    />
  );
}
