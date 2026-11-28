import "server-only";
import * as profileRepository from "@/features/profile/repositories/profileRepository";

// "My profile card" of the HRM dashboard: the signed-in user's OWN employee record, found through users.person_id (set by an
// administrator). No permission right is needed to see your own basic details, and nothing sensitive is read here (no bank,
// government ID, medical or salary data): name, placement, term, contact, date of birth (for the age), notice period.
// Returns { linked: false } when no employee is linked, so the dashboard can say so instead of failing.
export const myProfileService = {
  async getCard(actor) {
    if (!actor.personId) return { linked: false };
    const person = await profileRepository.getPerson(actor.personId);
    // A link to a person of another campus is treated as no link: the dashboard never shows another campus's data.
    if (!person || Number(person.campus_id) !== Number(actor.activeCampusId)) return { linked: false };

    const [term, profile] = await Promise.all([profileRepository.getCurrentTerm(person.id), profileRepository.getProfileRow(person.id)]);
    return {
      linked: true,
      personId: Number(person.id),
      fullName: person.full_name,
      mobile: person.mobile_no ?? profile?.phone ?? null,
      email: person.email ?? null,
      dateOfBirth: profile?.date_of_birth ?? null,
      noticePeriodDays: profile?.notice_period_days === null || profile?.notice_period_days === undefined ? null : Number(profile.notice_period_days),
      term: term
        ? {
            employeeId: Number(term.employee_id),
            empId: term.emp_id,
            employeeNo: term.employee_no,
            status: term.status,
            organization: term.organization_name,
            department: term.department_name,
            designation: term.designation_name,
            termStart: term.term_start,
            termEnd: term.term_end,
            employmentStart: term.employment_start,
          }
        : null,
    };
  },
};
