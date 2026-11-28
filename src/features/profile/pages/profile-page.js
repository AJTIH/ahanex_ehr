import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { resolveScope } from "@/lib/auth/scope";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { hrMasterService } from "@/features/hr-master/services/hrMasterService";
import { probationService } from "@/features/employee/services/probationService";
import { approvalService } from "@/features/approval/services/approvalService";
import { verificationService } from "@/features/profile/verification/services/verificationService";
import { ProfileApprovalBar } from "@/features/approval/components/profile-approval-bar";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import { profileService } from "@/features/profile/services/profileService";
import { profileDocumentService } from "@/features/profile/services/profileDocumentService";
import { profileActivityService } from "@/features/profile/services/profileActivityService";
import { statutoryService } from "@/features/profile/services/statutoryService";
import { bankService } from "@/features/profile/services/bankService";
import * as leaveBalanceReadRepository from "@/features/leave-balance/repositories/leaveBalanceReadRepository";
import { leaveBalanceReadService } from "@/features/leave-balance/services/leaveBalanceReadService";
import { ProfileHeader } from "../components/profile-header";
import { ProfileStickyHeader } from "../components/profile-sticky-header";
import { ProfileActivityRail, quickActions } from "../components/profile-activity-rail";
import { ProfileNav } from "../components/profile-nav";
import { SectionPersonal } from "../components/section-personal";
import { SectionContact } from "../components/section-contact";
import { SectionLanguages } from "../components/section-languages";
import { SectionVerification } from "../components/section-verification";
import { SectionStatutory } from "../components/section-statutory";
import { SectionBank } from "../components/section-bank";
import { SectionRelatives } from "../components/section-relatives";
import { SectionQualifications } from "../components/section-qualifications";
import { SectionRegistrations } from "../components/section-registrations";
import { SectionExperience } from "../components/section-experience";
import { SectionDocuments } from "../components/section-documents";
import { SectionLeave } from "../components/section-leave";

export const metadata = { title: "Employee profile — Ahanex" };

export default async function ProfilePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.PROFILE.ACCESS"); // the menu itself

  // The route carries the employee (term) id like the other employee pages; the profile belongs to the person.
  const employeeId = /^\d+$/.test(String(id)) ? Number(id) : null;
  const link = employeeId ? await profileRepository.getPersonIdOfEmployee(employeeId) : null;
  if (!link || Number(link.campus_id) !== Number(actor.activeCampusId)) notFound();
  const personId = Number(link.person_id);

  // The View right and the data scope are checked here, once, for the whole page.
  let profile;
  try {
    profile = await profileService.get(actor, personId);
  } catch (error) {
    if (error?.code === "PERSON_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  // The option lists need no right of the viewer: the profile right already covers the form that uses them. A value stored earlier and
  // deactivated since stays in its list (marked inactive) so the form still shows it; only the stored ids are asked for, so no other
  // inactive value can be chosen.
  const stored = (pick) => [profile.personal, profile.contact.permanent, profile.contact.present].map((part) => (part ? pick(part) : null)).filter((id) => id !== null && id !== undefined);
  const includeIds = {
    "blood-groups": stored((part) => part.bloodGroupId),
    religions: stored((part) => part.religionId),
    nationalities: stored((part) => part.nationalityId),
    grades: stored((part) => part.gradeId),
    "doctor-types": stored((part) => part.doctorTypeId),
    states: stored((part) => part.stateId),
    districts: stored((part) => part.districtId),
    localities: stored((part) => part.localityId),
  };
  // The lists: only the stored ids of the person's own entries are added to the active options, as above.
  const storedIds = (rows, pick) => rows.map(pick).filter((id) => id !== null && id !== undefined);
  Object.assign(includeIds, {
    "education-levels": storedIds(profile.qualifications, (row) => row.educationLevelId),
    courses: storedIds(profile.qualifications, (row) => row.courseId),
    specializations: storedIds(profile.qualifications, (row) => row.specializationId),
    boards: storedIds(profile.qualifications, (row) => row.boardId),
    universities: storedIds(profile.qualifications, (row) => row.universityId),
    "registration-councils": storedIds(profile.registrations, (row) => row.registrationCouncilId),
  });
  const [bloodGroups, religions, nationalities, grades, doctorTypes, states, districts, localities, educationLevels, courses, specializations, boards, universities, councils] = await Promise.all(
    Object.keys(includeIds).map((key) => hrMasterService.listActive(actor, key, { includeIds: includeIds[key] })),
  );

  // The Statutory and Bank sections are read only now, after the profile check above, because the services decide per person whether the
  // viewer holds the sensitive keys: a restricted answer carries no data at all. A missing encryption key shows the card as unavailable.
  const loadSensitive = async (call) => {
    try {
      return await call();
    } catch (error) {
      if (error?.code === "PROFILE_CRYPTO") return { unavailable: true };
      throw error;
    }
  };
  const [statutory, bank] = await Promise.all([loadSensitive(() => statutoryService.get(actor, personId)), loadSensitive(() => bankService.get(actor, personId))]);
  const bankFields = bank.restricted === false ? bank.fields : null;
  const banks = bankFields ? await hrMasterService.listActive(actor, "banks", { includeIds: bankFields.bankId ? [bankFields.bankId] : [] }) : [];

  // The probation chip is for a viewer who may see probation, and only when this term has one.
  let probation = null;
  if (profile.term && holdsAnywhere(actor, "HR.PROBATION.VIEW")) {
    try {
      probation = await probationService.get(actor, profile.term.employee_id);
    } catch (error) {
      // Only "not allowed" and "no probation" are expected; anything else is a real fault and must not vanish silently.
      if (error?.code !== "FORBIDDEN" && error?.code !== "NOT_FOUND") console.error("Profile: probation lookup failed", error);
      probation = null;
    }
  }

  // The documents (their own right, and both sensitive keys for an ID proof, are decided inside the service) and the photo. Removed
  // documents are included so "Show removed" needs no second request.
  const [documents, photo, changes] = await Promise.all([
    profileDocumentService.list(actor, personId, { includeInactive: true }),
    profileDocumentService.getPhoto(actor, personId),
    profileActivityService.recentChanges(actor, personId),
  ]);

  // The approval requests still open for this employee (the "pending" chips of At a glance). The probation one only for a viewer who may see probation.
  const [profileOpen, probationOpen] = await Promise.all([
    approvalService.openRequestsFor(actor, "EMPLOYEE_PROFILE", [employeeId]),
    holdsAnywhere(actor, "HR.PROBATION.VIEW") ? approvalService.openRequestsFor(actor, "PROBATION_CONFIRMATION", [employeeId]) : new Map(),
  ]);
  // The verification level still to be done (Level 1, then Level 2): only for a viewer who holds the verification View right for this employee.
  let profileVerification = null;
  if (profile.term && holdsAnywhere(actor, "HR.VERIFY.VIEW")) {
    try {
      profileVerification = await verificationService.pendingFor(actor, profile.term);
    } catch (error) {
      if (error?.code !== "FORBIDDEN") throw error; // not allowed for this employee: just no chip
    }
  }
  const pending = { profileApproval: profileOpen.get(employeeId) ?? null, probationConfirmation: probationOpen.get(employeeId) ?? null, profileVerification };

  // The Leave section: the person's own leave, or another employee's for a viewer holding HR.LEAVE.VIEW. The ledger service decides (own
  // record, else the right in scope); "not allowed" or "not found" just means no section. Viewers who could not pass are not asked at all.
  let leave = null;
  if (employeeId && (Number(actor.personId) === personId || holdsAnywhere(actor, "HR.LEAVE.VIEW"))) {
    try {
      const employmentId = await leaveBalanceReadRepository.getEmploymentIdOfTerm(employeeId);
      leave = employmentId ? await leaveBalanceReadService.getForEmployee(actor, employmentId) : null;
    } catch (error) {
      if (error?.code !== "FORBIDDEN" && error?.code !== "NOT_FOUND") logger.error("Profile: leave lookup failed", { error });
      leave = null;
    }
  }

  const readOnly = !profile.canEdit;
  // The small hint at the end of a quick link: how many entries a list has, or "Add" when it is empty and the viewer may add one.
  const hint = (count, mayAdd) => (count > 0 ? String(count) : mayAdd ? "Add" : null);
  const active = (rows) => rows.filter((row) => row.isActive).length;
  const navBadges = {
    relatives: hint(active(profile.relatives), !readOnly),
    qualifications: hint(active(profile.qualifications), !readOnly),
    registrations: hint(active(profile.registrations), !readOnly),
    experience: hint(active(profile.experience), !readOnly),
    documents: documents.canView ? hint(active(documents.documents), documents.canAdd) : null,
  };
  return (
    <div className="flex flex-col gap-5" data-profile-root>
      {/* The only way back: a round button floating in the top right corner of the page, always in reach while the sections scroll. */}
      <Button asChild size="icon" variant="outline" className="fixed top-[4.5rem] right-4 z-40 lg:right-6 size-10 rounded-full bg-card shadow-md hover:bg-muted" aria-label="Back to the employee" title="Back to the employee">
        <Link href={`/hr/employees/${employeeId}/edit`}>
          <ArrowLeft />
        </Link>
      </Button>

      <ProfileStickyHeader>
        <ProfileHeader profile={profile} probation={probation} pending={pending} photo={photo} canEditPhoto={profile.canEdit && resolveScope(actor, "HR.PROFILE.EDIT").all} viewOnly={readOnly} documentCount={documents.canView ? active(documents.documents) : null} />
      </ProfileStickyHeader>

      <ProfileApprovalBar employeeId={employeeId} latest={await approvalService.latestFor(actor, "EMPLOYEE_PROFILE", employeeId)} canSend={holdsAnywhere(actor, "HR.EMPLOYEE.EDIT")} canOpenRequest />

      <div className="grid gap-5 lg:grid-cols-[12rem_minmax(0,1fr)] xl:grid-cols-[12rem_minmax(0,1fr)_19rem]">
        <ProfileNav withLeave={Boolean(leave)} badges={navBadges} />
        <div className="flex min-w-0 flex-col gap-5">
          <SectionPersonal personId={personId} data={profile.personal} masters={{ bloodGroups, religions, nationalities, grades, doctorTypes }} readOnly={readOnly} />
          <SectionContact personId={personId} data={profile.contact} masters={{ states, districts, localities }} readOnly={readOnly} />
          <SectionLanguages personId={personId} data={profile.languages} readOnly={readOnly} />
          <SectionVerification personId={personId} data={profile.verification} readOnly={readOnly} />
          <SectionStatutory personId={personId} data={statutory} readOnly={readOnly} />
          <SectionBank personId={personId} data={bank} banks={banks} readOnly={readOnly} />
          <SectionRelatives personId={personId} rows={profile.relatives} readOnly={readOnly} />
          <SectionQualifications personId={personId} rows={profile.qualifications} masters={{ educationLevels, courses, specializations, boards, universities }} readOnly={readOnly} />
          <SectionRegistrations personId={personId} rows={profile.registrations} councils={councils} readOnly={readOnly} />
          <SectionExperience personId={personId} rows={profile.experience} readOnly={readOnly} />
          <SectionDocuments personId={personId} data={documents} viewerName={actor.displayName} />
          <SectionLeave data={leave} />
        </div>
        {/* The right card (wide screens): what needs attention, and where tasks, notifications and performance will appear. Pinned under the header like Quick links. */}
        <div className="sticky top-[calc(var(--profile-header-h,5rem)-1.5rem)] hidden max-h-[calc(100dvh-var(--profile-header-h,5rem)-4.5rem)] self-start overflow-y-auto xl:block">
          <ProfileActivityRail
            profile={profile}
            probation={probation}
            changes={changes}
            actions={quickActions({
              profile,
              probation,
              employeeId,
              can: {
                probationEdit: holdsAnywhere(actor, "HR.PROBATION.EDIT"),
                renewalEdit: holdsAnywhere(actor, "HR.RENEWAL.EDIT"),
                employeeEdit: holdsAnywhere(actor, "HR.EMPLOYEE.EDIT"),
                addDocument: documents.canAdd,
              },
            })}
          />
        </div>
      </div>
    </div>
  );
}
