import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { DashboardTopbar } from "@/components/layout/dashboard-topbar";
import { requireUser, listAccessibleMenuUrls, listAccessibleModules } from "@/lib/auth";
import { profilePhotoService } from "@/features/user/services/profilePhotoService";
import { notificationService } from "@/features/notification/services/notificationService";
import { approvalService } from "@/features/approval/services/approvalService";
import { teamAttendanceService } from "@/features/attendance/services/teamAttendanceService";
import { headMenuUrls } from "@/constants/nav";

// Every page in this shell requires a valid DB-backed session. Only plain, serialisable fields
// are passed to client components (never the permission map or any token). The sidebar picks
// the current module from the URL; each module's own layout enforces its access permission.
export default async function PortalLayout({ children }) {
  const current = await requireUser();
  const [photoFileName, gender] = await Promise.all([profilePhotoService.getFileName(current), profilePhotoService.getGender(current)]);
  const user = {
    displayName: current.displayName,
    email: current.email,
    gender,
    photoUrl: photoFileName ? `/api/users/${current.id}/photo?v=${photoFileName}` : null,
  };
  const modules = listAccessibleModules(current);
  const [notifications, approvalCount, isHead] = await Promise.all([
    notificationService.getSummary(current),
    approvalService.inboxCount(current),
    teamAttendanceService.isHead(current),
  ]);
  // Menu items the user may open (their menu ACCESS right); the sidebar and the menu search hide the others. Heads of department also see the
  // items that are theirs alone (Team attendance): no role right is involved, and the page checks again on the server.
  const menuUrls = [...listAccessibleMenuUrls(current), ...(isHead ? headMenuUrls() : [])];

  return (
    <SidebarProvider defaultOpen={false} className="h-svh overflow-hidden bg-sidebar">
      <AppSidebar user={user} modules={modules} menuUrls={menuUrls} />
      <SidebarInset className="overflow-hidden md:my-2 md:mr-2 md:rounded-xl md:shadow-sm md:ring-1 md:ring-sidebar-border">
        <DashboardTopbar user={user} campus={current.activeCampusName} modules={modules} menuUrls={menuUrls} notifications={notifications} approvalCount={approvalCount} />
        <main className="no-scrollbar flex-1 overflow-x-hidden overflow-y-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 md:p-6">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
