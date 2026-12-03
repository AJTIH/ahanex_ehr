// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ProfileActivityRail, changeLabel, nextOccurrence, profileAlerts, quickActions, timeAgo } from "@/features/profile/components/profile-activity-rail";

const TODAY = "2026-11-22";
const COMPLETE = {
  personal: { dateOfBirth: "1990-01-01", gender: "FEMALE", bloodGroupId: 2 },
  contact: { mobileNo: "9876543210", permanent: { line1: "x" } },
};
const profileOf = (patch = {}) => ({
  term: { status: "ACTIVE", term_end: null },
  registrations: [],
  verification: { required: false, status: null },
  ...COMPLETE,
  ...patch,
});
const texts = (alerts) => alerts.map((alert) => alert.text);

describe("profileAlerts", () => {
  it("has nothing to say about a complete profile with no dates coming up", () => {
    expect(profileAlerts(profileOf(), null, TODAY)).toEqual([]);
  });

  it("probation: how many days are left, a warning within 30 days, and danger once it is past its end date", () => {
    const soon = profileAlerts(profileOf(), { status: "IN_PROGRESS", endsOn: "2026-12-02" }, TODAY);
    expect(texts(soon)).toEqual(["Probation ends in 10 days (2 Dec 2026)"]);
    expect(soon[0].tone).toBe("warning");
    expect(profileAlerts(profileOf(), { status: "IN_PROGRESS", endsOn: "2027-03-01" }, TODAY)[0].tone).toBe("info");
    const late = profileAlerts(profileOf(), { status: "OVERDUE", endsOn: "2026-11-20" }, TODAY);
    expect(texts(late)).toEqual(["Probation ended 2 days ago and is not confirmed yet"]);
    expect(late[0].tone).toBe("danger");
    expect(profileAlerts(profileOf(), { status: "CONFIRMED", endsOn: "2026-01-01" }, TODAY)).toEqual([]);
  });

  it("the term: only an active term, only within 30 days of its end", () => {
    expect(texts(profileAlerts(profileOf({ term: { status: "ACTIVE", term_end: "2026-12-01" } }), null, TODAY))).toEqual(["The term ends in 9 days (1 Dec 2026)"]);
    expect(profileAlerts(profileOf({ term: { status: "ACTIVE", term_end: "2027-06-01" } }), null, TODAY)).toEqual([]);
    expect(profileAlerts(profileOf({ term: { status: "LEFT", term_end: "2026-12-01" } }), null, TODAY)).toEqual([]);
    expect(profileAlerts(profileOf({ term: { status: "ACTIVE", term_end: "2026-11-22" } }), null, TODAY)[0].text).toBe("The term ends today");
  });

  it("registrations: expired is danger, expiring within 60 days is a warning, removed or undated ones are ignored", () => {
    const registrations = [
      { id: 1, isActive: true, validUntil: "2026-10-01" },
      { id: 2, isActive: true, validUntil: "2027-01-10" },
      { id: 3, isActive: true, validUntil: "2028-01-01" },
      { id: 4, isActive: false, validUntil: "2020-01-01" },
      { id: 5, isActive: true, validUntil: null },
    ];
    const alerts = profileAlerts(profileOf({ registrations }), null, TODAY);
    expect(alerts.map((alert) => [alert.key, alert.tone])).toEqual([["registration-1", "danger"], ["registration-2", "warning"]]);
    expect(alerts[0].anchor).toBe("registrations");
  });

  it("verification: pending is a warning, failed is danger, done or not required says nothing", () => {
    expect(profileAlerts(profileOf({ verification: { required: true, status: "PENDING" } }), null, TODAY)[0]).toMatchObject({ text: "Background verification is pending", tone: "warning" });
    expect(profileAlerts(profileOf({ verification: { required: true, status: null } }), null, TODAY)[0].text).toBe("Background verification is pending");
    expect(profileAlerts(profileOf({ verification: { required: true, status: "FAILED" } }), null, TODAY)[0].tone).toBe("danger");
    expect(profileAlerts(profileOf({ verification: { required: true, status: "VERIFIED" } }), null, TODAY)).toEqual([]);
    expect(profileAlerts(profileOf({ verification: { required: false, status: "PENDING" } }), null, TODAY)).toEqual([]);
  });

  it("missing key details are counted and link to the Personal card", () => {
    const alerts = profileAlerts(profileOf({ personal: { dateOfBirth: null, gender: null, bloodGroupId: null } }), null, TODAY);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ text: "3 key details still missing from the profile", anchor: "personal", tone: "info" });
  });

  it("the most urgent come first: probation, term, registrations, verification, then missing details", () => {
    const alerts = profileAlerts(
      profileOf({
        term: { status: "ACTIVE", term_end: "2026-12-01" },
        registrations: [{ id: 1, isActive: true, validUntil: "2026-10-01" }],
        verification: { required: true, status: "PENDING" },
        personal: { dateOfBirth: null, gender: "FEMALE", bloodGroupId: 2 },
      }),
      { status: "OVERDUE", endsOn: "2026-11-20" },
      TODAY,
    );
    expect(alerts.map((alert) => alert.key)).toEqual(["probation", "term", "registration-1", "verification", "missing"]);
  });
});

describe("ProfileActivityRail", () => {
  it("says so when nothing needs attention", () => {
    render(<ProfileActivityRail today={TODAY} profile={profileOf()} />);
    expect(screen.getByText("Nothing needs attention.")).toBeTruthy();
  });

  it("shows the places for tasks, notifications and monthly performance without any invented numbers", () => {
    render(<ProfileActivityRail today={TODAY} profile={profileOf()} />);
    for (const title of ["Tasks", "Notifications", "Monthly performance"]) expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText("Coming with the task engine")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d+ (pending|overdue)/i);
  });

  it("an alert with a card to go to is a link to it", () => {
    render(<ProfileActivityRail today={TODAY} profile={profileOf({ verification: { required: true, status: "PENDING" } })} />);
    expect(screen.getByRole("link", { name: "Background verification is pending" }).getAttribute("href")).toBe("#verification");
  });
});

describe("recent changes", () => {
  it("turns an audit summary into a plain label", () => {
    expect(changeLabel("Profile: personal details saved")).toBe("Personal details saved");
    expect(changeLabel("Profile languages updated")).toBe("Languages updated");
    expect(changeLabel("Profile contact updated (contact details and addresses)")).toBe("Contact updated (contact details and addresses)");
    expect(changeLabel("")).toBe("Profile changed");
  });

  it("says how long ago, in the simplest unit", () => {
    const now = Date.parse("2026-11-22T12:00:00.000Z");
    expect(timeAgo("2026-11-22T11:59:40.000Z", now)).toBe("just now");
    expect(timeAgo("2026-11-22T11:55:00.000Z", now)).toBe("5 min ago");
    expect(timeAgo("2026-11-22T09:00:00.000Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-11-21T12:00:00.000Z", now)).toBe("1 day ago");
    expect(timeAgo("2026-11-12T12:00:00.000Z", now)).toBe("10 days ago");
    expect(timeAgo("2026-08-01T12:00:00.000Z", now)).toBe("1 Aug 2026");
    expect(timeAgo("nonsense", now)).toBe("");
  });

  it("lists the changes newest first with who made them, and says so when there are none", () => {
    const changes = [
      { id: 2, summary: "Profile: bank details saved", at: "2026-11-22T11:00:00.000Z", actor: "Anu Admin" },
      { id: 1, summary: "Profile: relative added", at: "2026-11-20T10:00:00.000Z", actor: "System" },
    ];
    const { unmount } = render(<ProfileActivityRail today={TODAY} profile={profileOf()} changes={changes} />);
    expect(screen.getByText("Recent changes")).toBeTruthy();
    expect(screen.getByText("Bank details saved")).toBeTruthy();
    expect(screen.getByText("Relative added")).toBeTruthy();
    expect(screen.getByText(/^Anu Admin ·/)).toBeTruthy();
    const items = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(items.findIndex((text) => text.includes("Bank details saved"))).toBeLessThan(items.findIndex((text) => text.includes("Relative added")));
    unmount();
    render(<ProfileActivityRail today={TODAY} profile={profileOf()} changes={[]} />);
    expect(screen.getByText("No changes recorded yet.")).toBeTruthy();
  });
});

describe("birthday and work anniversary", () => {
  it("nextOccurrence: this year if it has not passed, else next year; 29 February falls on the 28th in a year without one", () => {
    expect(nextOccurrence("1990-12-05", "2026-11-22")).toEqual({ date: "2026-12-05", years: 36 });
    expect(nextOccurrence("1990-11-22", "2026-11-22")).toEqual({ date: "2026-11-22", years: 36 });
    expect(nextOccurrence("1990-03-01", "2026-11-22")).toEqual({ date: "2027-03-01", years: 37 });
    expect(nextOccurrence("1992-02-29", "2026-11-22")).toEqual({ date: "2027-02-28", years: 35 });
    expect(nextOccurrence("1992-02-29", "2027-12-31")).toEqual({ date: "2028-02-29", years: 36 });
  });

  it("a birthday within 30 days is mentioned, one today says so, a later one is not", () => {
    const at = (dateOfBirth) => profileAlerts(profileOf({ personal: { ...COMPLETE.personal, dateOfBirth } }), null, TODAY).find((alert) => alert.key === "birthday");
    expect(at("1990-12-05").text).toBe("Birthday in 13 days (5 Dec 2026)");
    expect(at("1990-11-22").text).toBe("Birthday today");
    expect(at("1990-12-22").text).toBe("Birthday in 30 days (22 Dec 2026)");
    expect(at("1990-12-23")).toBeUndefined();
    expect(at(null)).toBeUndefined();
    expect(at("1990-12-05").tone).toBe("info");
  });

  it("a work anniversary counts from the day the person first joined, needs at least one full year, and only for an active term", () => {
    const at = (employment_start, status = "ACTIVE") => profileAlerts(profileOf({ term: { status, term_end: null, employment_start } }), null, TODAY).find((alert) => alert.key === "anniversary");
    expect(at("2021-12-01").text).toBe("Work anniversary in 9 days: 5 years");
    expect(at("2021-11-22").text).toBe("Work anniversary today: 5 years");
    expect(at("2025-12-01").text).toBe("Work anniversary in 9 days: 1 year");
    expect(at("2026-01-01")).toBeUndefined(); // not a full year yet
    expect(at("2021-06-01")).toBeUndefined(); // not within 30 days
    expect(at("2021-12-01", "LEFT")).toBeUndefined();
    expect(at(null)).toBeUndefined();
  });

  it("they come after the urgent alerts and before the missing-details note", () => {
    const alerts = profileAlerts(
      profileOf({ term: { status: "ACTIVE", term_end: "2026-12-01", employment_start: "2021-12-01" }, personal: { dateOfBirth: "1990-12-05", gender: null, bloodGroupId: 2 } }),
      { status: "OVERDUE", endsOn: "2026-11-20" },
      TODAY,
    );
    expect(alerts.map((alert) => alert.key)).toEqual(["probation", "term", "birthday", "anniversary", "missing"]);
  });
});

describe("quickActions", () => {
  const CAN = { probationEdit: true, renewalEdit: true, employeeEdit: true, addDocument: true };
  const keys = (args) => quickActions({ profile: profileOf(), probation: null, employeeId: 41, today: TODAY, can: CAN, ...args }).map((action) => action.key);

  it("offers only what the viewer may do AND what makes sense for this person", () => {
    expect(keys({})).toEqual(["employee", "document"]);
    expect(keys({ probation: { status: "IN_PROGRESS" } })).toEqual(["probation", "employee", "document"]);
    expect(keys({ probation: { status: "OVERDUE" } })).toContain("probation");
    expect(keys({ probation: { status: "CONFIRMED" } })).not.toContain("probation");
    expect(keys({ profile: profileOf({ term: { status: "ACTIVE", term_end: "2027-01-10" } }) })).toContain("renewal"); // 49 days away
    expect(keys({ profile: profileOf({ term: { status: "ACTIVE", term_end: "2027-06-01" } }) })).not.toContain("renewal");
    expect(keys({ profile: profileOf({ term: { status: "LEFT", term_end: "2026-12-01" } }) })).not.toContain("renewal");
  });

  it("each action needs its own right", () => {
    const probation = { status: "IN_PROGRESS" };
    const profile = profileOf({ term: { status: "ACTIVE", term_end: "2026-12-01" } });
    expect(keys({ probation, profile, can: { probationEdit: false, renewalEdit: true, employeeEdit: false, addDocument: false } })).toEqual(["renewal"]);
    expect(keys({ probation, profile, can: { probationEdit: true, renewalEdit: false, employeeEdit: false, addDocument: false } })).toEqual(["probation"]);
    expect(keys({ probation, profile, can: { probationEdit: false, renewalEdit: false, employeeEdit: false, addDocument: false } })).toEqual([]);
  });

  it("points to the screens where the step is done", () => {
    const [probation, renewal, employee, document] = quickActions({
      profile: profileOf({ term: { status: "ACTIVE", term_end: "2026-12-01" } }),
      probation: { status: "IN_PROGRESS" },
      employeeId: 41,
      today: TODAY,
      can: CAN,
    });
    expect(probation.href).toBe("/hr/employees/41/edit#probation");
    expect(renewal.href).toBe("/hr/renewals");
    expect(employee.href).toBe("/hr/employees/41/edit");
    expect(document.href).toBe("#documents");
  });

  it("the rail shows them as links under Quick actions, and omits the heading when there are none", () => {
    const actions = quickActions({ profile: profileOf(), probation: null, employeeId: 41, today: TODAY, can: CAN });
    const { unmount } = render(<ProfileActivityRail today={TODAY} profile={profileOf()} actions={actions} />);
    expect(screen.getByText("Quick actions")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open the employee record/ }).getAttribute("href")).toBe("/hr/employees/41/edit");
    unmount();
    render(<ProfileActivityRail today={TODAY} profile={profileOf()} actions={[]} />);
    expect(screen.queryByText("Quick actions")).toBeNull();
  });
});
