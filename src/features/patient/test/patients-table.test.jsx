// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PatientsTable } from "../components/patients-table";
import { PatientStatusTabs } from "../components/patient-status-tabs";

const today = new Date("2026-11-28T00:00:00Z");
const patient = (patch = {}) => ({
  id: 1, uhid: "UH0000001", fullName: "Ajith Arjun", dateOfBirth: "1990-05-05", dobIsEstimated: false, gender: "MALE", mobileNo: "9847012345",
  categoryName: "General", registeredAt: "2026-11-01T00:00:00.000Z", isActive: true, ...patch,
});

describe("PatientsTable", () => {
  it("shows the UHID, name, computed age, gender, mobile, category and status", () => {
    render(<PatientsTable items={[patient()]} today={today} emptyMessage="none" />);
    expect(screen.getByText("UH0000001")).toBeTruthy();
    expect(screen.getByText("Ajith Arjun")).toBeTruthy();
    expect(screen.getByText("36 y · Male")).toBeTruthy();
    expect(screen.getByText("9847012345")).toBeTruthy();
    expect(screen.getByText("General")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
  });

  it("marks an age estimated from a guessed birth date", () => {
    render(<PatientsTable items={[patient({ dobIsEstimated: true, dateOfBirth: "1996-01-01" })]} today={today} emptyMessage="none" />);
    expect(screen.getByText("~30 y · Male")).toBeTruthy();
  });

  it("shows Inactive for a deactivated patient", () => {
    render(<PatientsTable items={[patient({ isActive: false })]} today={today} emptyMessage="none" />);
    expect(screen.getByText("Inactive")).toBeTruthy();
  });

  it("links the UHID and the name to the record only for a user who may open the record page", () => {
    const { unmount } = render(<PatientsTable items={[patient()]} today={today} emptyMessage="none" />);
    expect(screen.getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(["/clinic/patients/1", "/clinic/patients/1"]);
    unmount();
    render(<PatientsTable items={[patient()]} today={today} emptyMessage="none" canOpen={false} />);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getByText("UH0000001")).toBeTruthy();
    expect(screen.getByText("Ajith Arjun")).toBeTruthy();
  });

  it("shows the empty message when there are no rows", () => {
    render(<PatientsTable items={[]} emptyMessage="No patients match this search." />);
    expect(screen.getByText("No patients match this search.")).toBeTruthy();
  });
});

describe("PatientStatusTabs", () => {
  it("links each tab with the search text kept, and Active as the plain list", () => {
    render(<PatientStatusTabs basePath="/clinic/patients" status="active" q="ajith" />);
    expect(screen.getByRole("link", { name: "Active" }).getAttribute("href")).toBe("/clinic/patients?q=ajith");
    expect(screen.getByRole("link", { name: "Inactive" }).getAttribute("href")).toBe("/clinic/patients?q=ajith&status=inactive");
    expect(screen.getByRole("link", { name: "All" }).getAttribute("href")).toBe("/clinic/patients?q=ajith&status=all");
  });

  it("marks the current tab", () => {
    render(<PatientStatusTabs basePath="/clinic/patients" status="all" q="" />);
    expect(screen.getByRole("link", { name: "All" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Active" }).getAttribute("href")).toBe("/clinic/patients");
  });
});
