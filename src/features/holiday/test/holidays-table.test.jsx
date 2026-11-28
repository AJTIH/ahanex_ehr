// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn(), back: vi.fn() }) }));
vi.mock("@/features/holiday/actions/holiday-actions", () => ({ getHolidayOrganizationsAction: vi.fn(), saveHolidayOrganizationsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { HolidaysTable } = await import("@/features/holiday/components/holidays-table");
const { HolidayYearSelect } = await import("@/features/holiday/components/holiday-year-select");
const { HolidayInstitutionSelect } = await import("@/features/holiday/components/holiday-institution-select");

const row = (id, holiday_date, name, patch = {}) => ({ id, campus_id: 1, holiday_date, name, holiday_type: "FESTIVAL", is_active: 1, institution_names: [], ...patch });
const seeded = [
  row(1, "2026-01-26", "Republic Day", { holiday_type: "NATIONAL" }),
  row(2, "2026-08-26", "Onam"),
  row(3, "2026-12-25", "Christmas", { holiday_type: "SPECIAL" }),
  row(4, "2026-03-04", "Old festival", { is_active: 0 }),
];

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("HolidaysTable", () => {
  it("shows date, weekday, name, type and status for the rows", () => {
    render(<HolidaysTable items={seeded} year={2026} canManage />);
    const republic = screen.getByText("Republic Day").closest("tr");
    expect(within(republic).getByText("2026-01-26")).toBeTruthy();
    expect(within(republic).getByText("Monday")).toBeTruthy();
    expect(within(republic).getByText("National holiday")).toBeTruthy();
    expect(within(republic).getByText("Active")).toBeTruthy();
    expect(within(screen.getByText("Christmas").closest("tr")).getByText("Special holiday")).toBeTruthy();
    expect(within(screen.getByText("Onam").closest("tr")).getByText("Festival")).toBeTruthy();
  });

  it("has an edit link on every row, and says View without the Edit right", () => {
    const { unmount } = render(<HolidaysTable items={seeded} year={2026} canManage />);
    expect(screen.getByRole("link", { name: "Edit Onam" }).getAttribute("href")).toBe("/settings/hrm/holidays/2/edit");
    unmount();
    render(<HolidaysTable items={seeded} year={2026} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Onam" })).toBeTruthy();
  });

  it("filters by the Inactive tab", async () => {
    const user = userEvent.setup();
    render(<HolidaysTable items={seeded} year={2026} canManage />);
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.getByText("Old festival")).toBeTruthy();
    expect(screen.queryByText("Onam")).toBeNull();
  });

  it("shows All institutions for a holiday with no institution rows, and the names for a limited one", () => {
    const items = [row(1, "2026-01-26", "Republic Day"), row(2, "2026-08-26", "Onam", { institution_names: ["Hospital", "Pharmacy"] })];
    render(<HolidaysTable items={items} year={2026} canManage />);
    expect(screen.getByRole("columnheader", { name: "Institutions" })).toBeTruthy();
    expect(within(screen.getByText("Republic Day").closest("tr")).getByText("All institutions")).toBeTruthy();
    const onam = screen.getByText("Onam").closest("tr");
    expect(within(onam).getByText("Hospital, Pharmacy")).toBeTruthy();
    expect(within(onam).queryByText("All institutions")).toBeNull();
  });

  it("shortens a long list to two names and a count, with the full list as the tooltip", () => {
    const names = ["Hospital", "Pharmacy", "Diagnostics", "Nursing college"];
    render(<HolidaysTable items={[row(1, "2026-08-26", "Onam", { institution_names: names })]} year={2026} canManage />);
    const cell = screen.getByText("Hospital, Pharmacy +2 more");
    expect(cell.getAttribute("title")).toBe(names.join(", "));
  });

  it("has an Institutions button on every row", () => {
    render(<HolidaysTable items={seeded} year={2026} canManage />);
    expect(screen.getByRole("button", { name: "Institutions of Onam" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Institutions of / })).toHaveLength(seeded.length);
  });

  it("names the year in the empty message", () => {
    render(<HolidaysTable items={[]} year={2031} canManage />);
    expect(screen.getByText(/No holidays in 2031/)).toBeTruthy();
  });
});

describe("HolidayYearSelect", () => {
  // A long list renders as the repo's type-to-filter select: a labelled combobox input whose value is the chosen year.
  it("shows the chosen year in a labelled select", () => {
    render(<HolidayYearSelect year={2026} />);
    expect(screen.getByRole("combobox", { name: "Year" }).value).toBe("2026");
  });

  it("shows a year outside the usual window when it is the chosen one", () => {
    render(<HolidayYearSelect year={2040} />);
    expect(screen.getByRole("combobox", { name: "Year" }).value).toBe("2040");
  });

  it("choosing another year goes to that year's list", async () => {
    replace.mockClear();
    const user = userEvent.setup();
    render(<HolidayYearSelect year={2026} />);
    await user.click(screen.getByRole("combobox", { name: "Year" }));
    await user.click(screen.getByRole("button", { name: "2027" }));
    expect(replace).toHaveBeenCalledWith("/settings/hrm/holidays?year=2027");
  });

  it("keeps the institution filter when the year changes", async () => {
    replace.mockClear();
    const user = userEvent.setup();
    render(<HolidayYearSelect year={2026} organizationId={3} />);
    await user.click(screen.getByRole("combobox", { name: "Year" }));
    await user.click(screen.getByRole("button", { name: "2027" }));
    expect(replace).toHaveBeenCalledWith("/settings/hrm/holidays?year=2027&organizationId=3");
  });
});

describe("HolidayInstitutionSelect", () => {
  // The campus has about eight institutions, so (with All institutions) this is the repo's type-to-filter select: choices are buttons.
  const organizations = ["Hospital", "Pharmacy", "Diagnostics", "Nursing college", "Dental", "Eye care", "Rehab", "Wellness"].map((name, i) => ({ id: i + 1, name }));

  it("shows All institutions when no institution is chosen, and the chosen institution otherwise", () => {
    const { unmount } = render(<HolidayInstitutionSelect year={2026} organizations={organizations} />);
    expect(screen.getByRole("combobox", { name: "Institution" }).value).toBe("All institutions");
    unmount();
    render(<HolidayInstitutionSelect year={2026} organizationId={2} organizations={organizations} />);
    expect(screen.getByRole("combobox", { name: "Institution" }).value).toBe("Pharmacy");
  });

  it("offers All institutions and every institution as choices", async () => {
    const user = userEvent.setup();
    render(<HolidayInstitutionSelect year={2026} organizations={organizations} />);
    await user.click(screen.getByRole("combobox", { name: "Institution" }));
    expect(screen.getByRole("button", { name: "All institutions" })).toBeTruthy();
    for (const { name } of organizations) expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("choosing an institution puts it in the address with the year", async () => {
    replace.mockClear();
    const user = userEvent.setup();
    render(<HolidayInstitutionSelect year={2026} organizations={organizations} />);
    await user.click(screen.getByRole("combobox", { name: "Institution" }));
    await user.click(screen.getByRole("button", { name: "Pharmacy" }));
    expect(replace).toHaveBeenCalledWith("/settings/hrm/holidays?year=2026&organizationId=2");
  });

  it("choosing All institutions removes the filter from the address", async () => {
    replace.mockClear();
    const user = userEvent.setup();
    render(<HolidayInstitutionSelect year={2026} organizationId={2} organizations={organizations} />);
    await user.click(screen.getByRole("combobox", { name: "Institution" }));
    await user.click(screen.getByRole("button", { name: "All institutions" }));
    expect(replace).toHaveBeenCalledWith("/settings/hrm/holidays?year=2026");
  });
});
