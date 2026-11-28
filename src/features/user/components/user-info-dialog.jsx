import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function UserInfoDialog() {
  return (
    <MasterInfoDialog
      title="Users"
      whatIsIt="The people who can sign in to Ahanex. Each user has a status and one or more roles, each valid for a specific campus."
      whatItsFor="What a user may do is decided by the roles assigned to them per campus — never by what the screen shows. Disabling or locking a user signs them out immediately."
      example={<span className="font-mono">anair — Anita Nair — Ward Supervisor @ MAIN-CAMPUS</span>}
    />
  );
}
