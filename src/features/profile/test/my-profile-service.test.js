import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/features/profile/repositories/profileRepository", () => ({
  getPerson: vi.fn(),
  getCurrentTerm: vi.fn(),
  getProfileRow: vi.fn(),
}));

import * as repo from "@/features/profile/repositories/profileRepository";
import { myProfileService } from "@/features/profile/services/myProfileService";

const actor = { id: 1, personId: 7, activeCampusId: 1 };

beforeEach(() => vi.resetAllMocks());

describe("myProfileService.getCard", () => {
  it("is not linked when the login has no person", async () => {
    expect(await myProfileService.getCard({ ...actor, personId: null })).toEqual({ linked: false });
    expect(repo.getPerson).not.toHaveBeenCalled();
  });

  it("treats a person of another campus as not linked", async () => {
    repo.getPerson.mockResolvedValue({ id: 7, campus_id: 2, full_name: "A B" });
    expect(await myProfileService.getCard(actor)).toEqual({ linked: false });
  });

  it("returns the card with the current term", async () => {
    repo.getPerson.mockResolvedValue({ id: 7, campus_id: 1, full_name: "Anu Thomas", mobile_no: "9999999999", email: "a@x.in" });
    repo.getProfileRow.mockResolvedValue({ date_of_birth: "1990-01-01", notice_period_days: 30 });
    repo.getCurrentTerm.mockResolvedValue({ employee_id: 3, employee_no: "EMP1", emp_id: 11, status: "ACTIVE", organization_name: "Org", department_name: "Dept", designation_name: "Nurse", term_start: "2020-01-01", term_end: null, employment_start: "2020-01-01" });
    const card = await myProfileService.getCard(actor);
    expect(card).toMatchObject({ linked: true, fullName: "Anu Thomas", noticePeriodDays: 30, term: { employeeId: 3, designation: "Nurse", status: "ACTIVE" } });
  });

  it("returns a card without a term when the person has no employment", async () => {
    repo.getPerson.mockResolvedValue({ id: 7, campus_id: 1, full_name: "Anu Thomas" });
    repo.getProfileRow.mockResolvedValue(null);
    repo.getCurrentTerm.mockResolvedValue(null);
    expect(await myProfileService.getCard(actor)).toMatchObject({ linked: true, term: null, noticePeriodDays: null });
  });
});
