import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function RoleInfoDialog() {
  return (
    <MasterInfoDialog
      title="Roles"
      whatIsIt="A named bundle of permissions, such as Administrator or Viewer. Roles are given to users per campus."
      whatItsFor="Permissions decide what a user may do in each campus. You can only grant permissions you hold yourself, and the Super Administrator role is locked so the system can never be left without an administrator."
      example={<span className="font-mono">VIEWER — DASHBOARD.VIEW, USER.VIEW, ROLE.VIEW</span>}
    />
  );
}
