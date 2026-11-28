// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { AttendanceSheetActions } = await import("@/features/attendance/components/attendance-sheet-actions");

afterEach(cleanup);

describe("AttendanceSheetActions", () => {
  it("on the Sheet the Excel and PDF links carry the choice and the format", () => {
    render(<AttendanceSheetActions query="organization=3&department=1&month=2026-11" view="sheet" />);
    expect(screen.getByRole("link", { name: /Excel/ }).getAttribute("href")).toBe("/api/attendance/sheet?format=xlsx&organization=3&department=1&month=2026-11");
    expect(screen.getByRole("link", { name: /PDF/ }).getAttribute("href")).toBe("/api/attendance/sheet?format=pdf&organization=3&department=1&month=2026-11");
  });

  it("Print opens the print dialog", () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    render(<AttendanceSheetActions view="sheet" />);
    fireEvent.click(screen.getByRole("button", { name: /Print/ }));
    expect(print).toHaveBeenCalled();
  });

  it("the switch keeps the choice: Sheet adds view=sheet, Summary drops it", () => {
    render(<AttendanceSheetActions query="department=1" view="summary" />);
    expect(screen.getByRole("link", { name: "Sheet" }).getAttribute("href")).toBe("/hr/attendance-report?department=1&view=sheet");
    expect(screen.getByRole("link", { name: "Summary" }).getAttribute("href")).toBe("/hr/attendance-report?department=1");
  });

  it("the Summary view offers no file buttons", () => {
    render(<AttendanceSheetActions view="summary" />);
    expect(screen.queryByRole("link", { name: /Excel/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Print/ })).toBeNull();
  });
});
