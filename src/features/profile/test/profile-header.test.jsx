// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  forbidden: vi.fn(() => {
    throw new Error("FORBIDDEN_PAGE");
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND_PAGE");
  }),
}));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(), requirePagePermission: vi.fn(), holdsAnywhere: vi.fn() }));
vi.mock("@/features/hr-master/services/hrMasterService", () => ({ hrMasterService: { listActive: vi.fn() } }));
vi.mock("@/features/employee/services/probationService", () => ({ probationService: { get: vi.fn() } }));
vi.mock("@/features/approval/services/approvalService", () => ({ approvalService: { latestFor: vi.fn(async () => null), openRequestsFor: vi.fn(async () => new Map()) } }));
vi.mock("@/features/profile/verification/services/verificationService", () => ({ verificationService: { pendingFor: vi.fn(async () => null) } }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({ getPersonIdOfEmployee: vi.fn() }));
vi.mock("@/features/profile/services/profileService", () => ({ profileService: { get: vi.fn() } }));
vi.mock("@/features/profile/services/profileDocumentService", () => ({ profileDocumentService: { list: vi.fn(), getPhoto: vi.fn() } }));
vi.mock("@/features/profile/services/profileActivityService", () => ({ profileActivityService: { recentChanges: vi.fn() } }));
vi.mock("@/features/profile/actions/document-actions", () => ({ openPhotoAction: vi.fn(), setPhotoAction: vi.fn(), addDocumentAction: vi.fn(), deactivateDocumentAction: vi.fn(), openDocumentAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyDeleted: vi.fn() }));
vi.mock("@/features/profile/components/section-documents", () => ({ SectionDocuments: () => null }));
vi.mock("@/features/profile/services/statutoryService", () => ({ statutoryService: { get: vi.fn() } }));
vi.mock("@/features/profile/services/bankService", () => ({ bankService: { get: vi.fn() } }));
// The sections and the navigation are tested on their own; here they are empty stand-ins.
vi.mock("@/features/profile/components/section-statutory", () => ({ SectionStatutory: ({ data }) => <div data-testid="statutory-stub">{JSON.stringify(data)}</div> }));
vi.mock("@/features/profile/components/section-bank", () => ({ SectionBank: ({ data }) => <div data-testid="bank-stub">{JSON.stringify(data)}</div> }));
vi.mock("@/features/profile/components/section-personal", () => ({ SectionPersonal: () => null }));
vi.mock("@/features/profile/components/section-contact", () => ({ SectionContact: () => null }));
vi.mock("@/features/profile/components/section-languages", () => ({ SectionLanguages: () => null }));
vi.mock("@/features/profile/components/section-verification", () => ({ SectionVerification: () => null }));
vi.mock("@/features/profile/components/section-relatives", () => ({ SectionRelatives: () => null }));
vi.mock("@/features/profile/components/section-qualifications", () => ({ SectionQualifications: () => null }));
vi.mock("@/features/profile/components/section-registrations", () => ({ SectionRegistrations: () => null }));
vi.mock("@/features/profile/components/section-experience", () => ({ SectionExperience: () => null }));
vi.mock("@/features/profile/components/profile-nav", () => ({ ProfileNav: () => null }));

const { requireUser, requirePagePermission, holdsAnywhere } = await import("@/lib/auth");
const { hrMasterService } = await import("@/features/hr-master/services/hrMasterService");
const { probationService } = await import("@/features/employee/services/probationService");
const { approvalService } = await import("@/features/approval/services/approvalService");
const { verificationService } = await import("@/features/profile/verification/services/verificationService");
const profileRepository = await import("@/features/profile/repositories/profileRepository");
const { profileService } = await import("@/features/profile/services/profileService");
const { profileDocumentService } = await import("@/features/profile/services/profileDocumentService");
const { profileActivityService } = await import("@/features/profile/services/profileActivityService");
const { statutoryService } = await import("@/features/profile/services/statutoryService");
const { bankService } = await import("@/features/profile/services/bankService");
const { ProfileHeader, profileCompleteness, serviceLabel } = await import("@/features/profile/components/profile-header");
const { default: ProfilePage } = await import("@/features/profile/pages/profile-page");
const { addDays, campusToday } = await import("@/features/employee/rules/termRules");

const ACTOR = { id: 5, activeCampusId: 1 };
const EMPTY_ADDRESS = { line1: "5 Temple Rd", line2: null, pincode: null, stateId: 1, districtId: 10, localityId: 100 };
const profileOf = (patch = {}) => ({
  person: { id: 9, full_name: "Asha Nair", mobile_no: null },
  term: { employee_id: 41, employee_no: 7007, emp_id: 1005, status: "ACTIVE", organization_name: "Hospital", department_name: "Human Resources", designation_name: "Manager", term_start: "2026-01-05", term_end: null },
  canEdit: true,
  personal: { dateOfBirth: null, gender: null, maritalStatus: null, spouseOrGuardian: null, bloodGroupId: null, religionId: null, nationalityId: null, noticePeriodDays: null, remarks: null, updatedAt: null },
  contact: { mobileNo: null, email: null, phone: null, permanent: null, present: null, updatedAt: null },
  languages: { languages: [], updatedAt: null },
  verification: { required: false, status: null, remarks: null, secondLevelRequired: false, secondLevelStatus: null, secondLevelRemarks: null, updatedAt: null },
  relatives: [],
  qualifications: [],
  registrations: [],
  experience: [],
  ...patch,
});
const withPersonal = (patch) => profileOf({ personal: { ...profileOf().personal, ...patch } });
const withContact = (patch) => profileOf({ contact: { ...profileOf().contact, ...patch } });

describe("profileCompleteness", () => {
  it("is 0 of 5 for an empty profile", () => {
    expect(profileCompleteness(profileOf())).toEqual({ filled: 0, total: 5 });
  });

  it("counts each of the five fields on its own", () => {
    expect(profileCompleteness(withPersonal({ dateOfBirth: "1990-04-12" })).filled).toBe(1);
    expect(profileCompleteness(withPersonal({ gender: "FEMALE" })).filled).toBe(1);
    expect(profileCompleteness(withContact({ mobileNo: "9876543210" })).filled).toBe(1);
    expect(profileCompleteness(withContact({ permanent: EMPTY_ADDRESS })).filled).toBe(1);
    expect(profileCompleteness(withPersonal({ bloodGroupId: 2 })).filled).toBe(1);
  });

  it("does not count a present address, a religion or a marital status", () => {
    expect(profileCompleteness(withContact({ present: EMPTY_ADDRESS })).filled).toBe(0);
    expect(profileCompleteness(withPersonal({ religionId: 2, maritalStatus: "SINGLE" })).filled).toBe(0);
  });

  it("is 5 of 5 when all five are filled, and the header shows the chip", () => {
    const full = profileOf({
      personal: { ...profileOf().personal, dateOfBirth: "1990-04-12", gender: "FEMALE", bloodGroupId: 2 },
      contact: { ...profileOf().contact, mobileNo: "9876543210", permanent: EMPTY_ADDRESS },
    });
    expect(profileCompleteness(full)).toEqual({ filled: 5, total: 5 });
    render(<ProfileHeader profile={full} />);
    expect(screen.getByText("Profile 5 of 5")).toBeTruthy();
  });
});

describe("ProfileHeader", () => {
  it("shows the name, the initials, the numbers and the placement", () => {
    render(<ProfileHeader profile={profileOf()} />);
    expect(screen.getByRole("heading", { name: "Asha Nair" })).toBeTruthy();
    expect(screen.getByText("AN")).toBeTruthy();
    expect(screen.getByText("7007")).toBeTruthy(); // the Emp No
    expect(screen.queryByText("1005")).toBeNull(); // the Emp ID is never shown
    expect(screen.getByText("Manager · Human Resources")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
  });

  it("shows no probation chip without a probation", () => {
    render(<ProfileHeader profile={profileOf()} probation={null} />);
    expect(screen.queryByText(/robation/)).toBeNull();
  });
});

describe("ProfilePage probation chip and stored master values", () => {
  let probationRight;
  beforeEach(() => {
    vi.clearAllMocks();
    probationRight = true;
    requireUser.mockResolvedValue(ACTOR);
    requirePagePermission.mockResolvedValue(undefined);
    holdsAnywhere.mockImplementation((actor, code) => (code === "HR.PROBATION.VIEW" ? probationRight : true));
    profileRepository.getPersonIdOfEmployee.mockResolvedValue({ person_id: 9, campus_id: 1 });
    profileService.get.mockResolvedValue(profileOf());
    hrMasterService.listActive.mockResolvedValue([]);
    probationService.get.mockResolvedValue({ status: "IN_PROGRESS" });
    statutoryService.get.mockResolvedValue({ restricted: true });
    profileDocumentService.list.mockResolvedValue({ canView: true, canAdd: false, canAddIdProof: false, hiddenCount: 0, documents: [] });
    profileDocumentService.getPhoto.mockResolvedValue(null);
    profileActivityService.recentChanges.mockResolvedValue([]);
    bankService.get.mockResolvedValue({ restricted: true });
  });
  const renderPage = async () => render(await ProfilePage({ params: Promise.resolve({ id: "41" }) }));

  it("appears when the viewer holds HR.PROBATION.VIEW and the probation loads", async () => {
    await renderPage();
    expect(probationService.get).toHaveBeenCalledWith(ACTOR, 41);
    expect(screen.getByText("On probation")).toBeTruthy();
  });

  it("does not appear, and probation is not even read, without HR.PROBATION.VIEW", async () => {
    probationRight = false;
    await renderPage();
    expect(probationService.get).not.toHaveBeenCalled();
    expect(screen.queryByText("On probation")).toBeNull();
  });

  it("a probation that cannot be read gives no chip and no error", async () => {
    probationService.get.mockRejectedValue(new Error("boom"));
    await renderPage();
    expect(screen.getByRole("heading", { name: "Asha Nair" })).toBeTruthy();
    expect(screen.queryByText(/Probation/)).toBeNull();
  });

  it("asks each master list for the ids already stored, so a deactivated value is still shown", async () => {
    profileService.get.mockResolvedValue(
      profileOf({
        personal: { ...profileOf().personal, bloodGroupId: 2, religionId: 3 },
        contact: { ...profileOf().contact, permanent: EMPTY_ADDRESS, present: { ...EMPTY_ADDRESS, districtId: 11 } },
      }),
    );
    await renderPage();
    const idsFor = (key) => hrMasterService.listActive.mock.calls.find((call) => call[1] === key)[2].includeIds;
    expect(idsFor("blood-groups")).toEqual([2]);
    expect(idsFor("religions")).toEqual([3]);
    expect(idsFor("nationalities")).toEqual([]);
    expect(idsFor("states")).toEqual([1, 1]);
    expect(idsFor("districts")).toEqual([10, 11]);
    expect(idsFor("localities")).toEqual([100, 100]);
  });

  it("passes nothing but the restricted marker to the Statutory and Bank sections, and does not load the banks", async () => {
    await renderPage();
    expect(screen.getByTestId("statutory-stub").textContent).toBe('{"restricted":true}');
    expect(screen.getByTestId("bank-stub").textContent).toBe('{"restricted":true}');
    expect(hrMasterService.listActive.mock.calls.some((call) => call[1] === "banks")).toBe(false);
  });

  it("loads the banks (with the stored one) only when the Bank section is not restricted", async () => {
    bankService.get.mockResolvedValue({ restricted: false, updatedAt: null, fields: { bankId: 12, branch: null, accountNo: { present: false, last4: null }, ifsc: null, salaryType: null } });
    await renderPage();
    expect(hrMasterService.listActive.mock.calls.find((call) => call[1] === "banks")[2]).toEqual({ includeIds: [12] });
  });

  it("does not read the sensitive sections when the profile itself is refused", async () => {
    profileService.get.mockRejectedValue(Object.assign(new Error("no"), { code: "FORBIDDEN" }));
    await expect(renderPage()).rejects.toThrow("FORBIDDEN_PAGE");
    expect(statutoryService.get).not.toHaveBeenCalled();
    expect(bankService.get).not.toHaveBeenCalled();
  });

  it("a missing encryption key turns the sections into an unavailable marker instead of crashing the page", async () => {
    statutoryService.get.mockRejectedValue(Object.assign(new Error("Profile encryption is not available."), { code: "PROFILE_CRYPTO" }));
    await renderPage();
    expect(screen.getByRole("heading", { name: "Asha Nair" })).toBeTruthy();
    expect(screen.getByTestId("statutory-stub").textContent).toBe('{"unavailable":true}');
  });

  it("any other error from the sensitive services propagates", async () => {
    bankService.get.mockRejectedValue(new Error("boom"));
    await expect(renderPage()).rejects.toThrow("boom");
  });

  it("refuses a viewer outside the scope with the standard forbidden state", async () => {
    profileService.get.mockRejectedValue(Object.assign(new Error("no"), { code: "FORBIDDEN" }));
    await expect(renderPage()).rejects.toThrow("FORBIDDEN_PAGE");
  });
});

describe("serviceLabel (the In service figure of the At a glance panel)", () => {
  it("is whole years and months from the start of the term to today", () => {
    expect(serviceLabel("2024-01-15", "2026-04-20")).toBe("2 yrs 3 mo");
    expect(serviceLabel("2025-04-20", "2026-04-20")).toBe("1 yr");
    expect(serviceLabel("2026-01-05", "2026-06-04")).toBe("4 mo"); // the fifth month is not complete until the 5th
  });
  it("says New in the first month, and nothing for a start in the future or a missing date", () => {
    expect(serviceLabel("2026-04-10", "2026-04-20")).toBe("New");
    expect(serviceLabel("2026-05-01", "2026-04-20")).toBeNull();
    expect(serviceLabel(null, "2026-04-20")).toBeNull();
  });
});

describe("ProfileHeader: At a glance", () => {
  const today = campusToday();
  const contractProfile = (patch = {}) => profileOf({ term: { ...profileOf().term, stage: "CONTRACT", category_name: "Contract", term_start: addDays(today, -90), term_end: addDays(today, 272), ...patch } });
  const glance = (container) => container.querySelector('ul[aria-label="At a glance"]');
  const chip = (container, id) => container.querySelector(`[data-glance="${id}"]`);
  const ids = (container) => [...glance(container).children].map((li) => li.dataset.glance);

  it("is a column of full-width chips", () => {
    const { container } = render(<ProfileHeader profile={contractProfile()} probation={{ status: "IN_PROGRESS", startedOn: addDays(today, -90), endsOn: today }} documentCount={4} />);
    expect(glance(container).className).toContain("flex-col");
    for (const li of glance(container).children) expect(li.className, li.dataset.glance).toContain("w-full");
  });

  it("puts the probation and the contract first, with the label, the end date and the days left, and the two figures last", () => {
    const { container } = render(<ProfileHeader profile={contractProfile()} probation={{ status: "IN_PROGRESS", startedOn: addDays(today, -90), endsOn: today }} documentCount={4} />);
    expect(ids(container)).toEqual(["probation", "contract", "service", "documents"]);
    expect(chip(container, "probation").textContent).toMatch(/On probation.*ends .*Ends today/);
    expect(chip(container, "contract").textContent).toMatch(/In contract.*ends .*272 days to go/);
    expect(chip(container, "documents").textContent).toBe("Documents4");
  });

  it("is no longer in the badge row of the header, and there is no Age and no Notice period", () => {
    const profile = contractProfile();
    profile.personal = { ...profile.personal, dateOfBirth: "1990-05-17", noticePeriodDays: 30 };
    const { container } = render(<ProfileHeader profile={profile} probation={{ status: "IN_PROGRESS", startedOn: addDays(today, -90), endsOn: addDays(today, 40) }} />);
    const termEnds = screen.getByText(`Term ends ${addDays(today, 272)}`);
    expect(termEnds.parentElement.querySelector("[data-glance]")).toBeNull();
    expect(glance(container).textContent).not.toMatch(/Age|Notice period/);
    expect(screen.queryByText("30 days")).toBeNull();
  });

  it("every chip, in the badge row and in At a glance, is the same 20px height", () => {
    const { container } = render(
      <ProfileHeader
        profile={contractProfile()}
        probation={{ status: "IN_PROGRESS", startedOn: addDays(today, -90), endsOn: today }}
        pending={{ profileApproval: { requestNo: 3 }, probationConfirmation: { requestNo: 4 }, profileVerification: { level: 1 } }}
        documentCount={2}
        viewOnly
      />,
    );
    const termEnds = screen.getByText(`Term ends ${addDays(today, 272)}`);
    for (const badge of termEnds.parentElement.children) expect(badge.className, badge.textContent).toContain("h-5");
    for (const li of glance(container).children) {
      expect(li.className, li.dataset.glance).toContain("h-5");
      expect(li.className, li.dataset.glance).toContain("rounded-4xl");
    }
  });

  it("colors the probation and the contract by how close the date is", () => {
    const soon = render(<ProfileHeader profile={contractProfile({ term_end: addDays(today, 20) })} probation={{ status: "IN_PROGRESS", startedOn: addDays(today, -90), endsOn: addDays(today, 3) }} />);
    expect(chip(soon.container, "probation").className).toContain("bg-destructive/10"); // 3 days: red
    expect(chip(soon.container, "contract").className).toContain("bg-destructive/10"); // 20 days of a term: red (30 or fewer)
    soon.unmount();
    const calm = render(<ProfileHeader profile={contractProfile()} probation={{ status: "IN_PROGRESS", startedOn: addDays(today, -90), endsOn: addDays(today, 60) }} />);
    expect(chip(calm.container, "probation").className).toContain("bg-success/10");
    expect(chip(calm.container, "contract").className).toContain("bg-success/10");
  });

  it("shows the three pending chips only for what is pending, in amber, in a fixed order", () => {
    const none = render(<ProfileHeader profile={profileOf()} pending={{ profileApproval: null, probationConfirmation: null, profileVerification: null }} />);
    expect(ids(none.container)).toEqual(["service", "documents"]);
    none.unmount();
    const { container } = render(<ProfileHeader profile={profileOf()} pending={{ profileApproval: { requestNo: 12 }, probationConfirmation: { requestNo: 15 }, profileVerification: { level: 2 } }} />);
    expect(ids(container)).toEqual(["profile-approval", "profile-verification", "probation-confirmation", "service", "documents"]);
    expect(chip(container, "profile-approval").textContent).toBe("Profile approval pendingrequest 12");
    expect(chip(container, "profile-verification").textContent).toBe("Profile verification pendingLevel 2");
    expect(chip(container, "probation-confirmation").textContent).toBe("Probation confirmation pendingrequest 15");
    for (const id of ["profile-approval", "profile-verification", "probation-confirmation"]) expect(chip(container, id).className).toContain("bg-warning/10");
  });

  it("leaves out the probation chip once confirmed (a quiet badge in the header says so), and the contract chip for a permanent employee", () => {
    const { container } = render(
      <ProfileHeader
        profile={profileOf({ term: { ...profileOf().term, stage: "PERMANENT", term_end: null } })}
        probation={{ status: "CONFIRMED", startedOn: addDays(today, -300), endsOn: addDays(today, -120), confirmedOn: addDays(today, -120) }}
      />,
    );
    expect(ids(container)).toEqual(["service", "documents"]);
    expect(screen.getByText("Probation confirmed")).toBeTruthy();
  });

  it("shows the time in service and the documents as colored chips, and a dash on a neutral chip when unknown", () => {
    const known = render(<ProfileHeader profile={profileOf({ term: { ...profileOf().term, term_start: "2024-01-05" } })} documentCount={4} />);
    expect(chip(known.container, "service").className).toContain("bg-chart-1/10"); // blue
    expect(chip(known.container, "documents").className).toContain("bg-chart-3/10"); // orange
    expect(chip(known.container, "service").textContent).toMatch(/^In service\d/);
    known.unmount();
    const { container } = render(<ProfileHeader profile={profileOf()} documentCount={null} />);
    expect(chip(container, "documents").textContent).toBe("Documents—");
    expect(chip(container, "documents").className).toContain("bg-muted/50");
    expect(chip(container, "documents").className).not.toContain("bg-chart-3");
  });
});

describe("ProfilePage: the pending chips of At a glance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUser.mockResolvedValue(ACTOR);
    requirePagePermission.mockResolvedValue(undefined);
    holdsAnywhere.mockImplementation(() => true);
    profileRepository.getPersonIdOfEmployee.mockResolvedValue({ person_id: 9, campus_id: 1 });
    profileService.get.mockResolvedValue(profileOf());
    hrMasterService.listActive.mockResolvedValue([]);
    probationService.get.mockResolvedValue(null);
    statutoryService.get.mockResolvedValue({ restricted: true });
    profileDocumentService.list.mockResolvedValue({ canView: true, canAdd: false, canAddIdProof: false, hiddenCount: 0, documents: [] });
    profileDocumentService.getPhoto.mockResolvedValue(null);
    profileActivityService.recentChanges.mockResolvedValue([]);
    bankService.get.mockResolvedValue({ restricted: true });
    approvalService.latestFor.mockResolvedValue(null);
    approvalService.openRequestsFor.mockResolvedValue(new Map());
    verificationService.pendingFor.mockResolvedValue(null);
  });
  const renderPage = async () => render(await ProfilePage({ params: Promise.resolve({ id: "41" }) }));

  it("shows an open profile-approval request, an open probation request and the verification level still to do", async () => {
    approvalService.openRequestsFor.mockImplementation(async (_actor, kind) => new Map([[41, { requestId: 1, requestNo: kind === "EMPLOYEE_PROFILE" ? 12 : 15 }]]));
    verificationService.pendingFor.mockResolvedValue({ level: 1 });
    await renderPage();
    expect(screen.getByText("Profile approval pending")).toBeTruthy();
    expect(screen.getByText("request 12")).toBeTruthy();
    expect(screen.getByText("Probation confirmation pending")).toBeTruthy();
    expect(screen.getByText("request 15")).toBeTruthy();
    expect(screen.getByText("Profile verification pending")).toBeTruthy();
    expect(verificationService.pendingFor).toHaveBeenCalledWith(ACTOR, expect.objectContaining({ employee_id: 41 }));
  });

  it("asks nothing about probation or verification of a viewer without those rights", async () => {
    holdsAnywhere.mockImplementation((_actor, code) => code !== "HR.PROBATION.VIEW" && code !== "HR.VERIFY.VIEW");
    await renderPage();
    expect(approvalService.openRequestsFor).toHaveBeenCalledTimes(1);
    expect(approvalService.openRequestsFor).toHaveBeenCalledWith(ACTOR, "EMPLOYEE_PROFILE", [41]);
    expect(verificationService.pendingFor).not.toHaveBeenCalled();
    for (const label of ["Profile approval pending", "Probation confirmation pending", "Profile verification pending"]) expect(screen.queryByText(label)).toBeNull();
  });

  it("a verification that is not allowed for this employee gives no chip and no error", async () => {
    verificationService.pendingFor.mockRejectedValue(Object.assign(new Error("no"), { code: "FORBIDDEN" }));
    await renderPage();
    expect(screen.queryByText("Profile verification pending")).toBeNull();
  });

  it("any other verification error propagates", async () => {
    verificationService.pendingFor.mockRejectedValue(new Error("db down"));
    await expect(renderPage()).rejects.toThrow("db down");
  });
});
