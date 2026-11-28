// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifySaved: vi.fn() }));
vi.mock("@/features/leave-balance/actions/leave-opening-actions", () => ({
  saveOpeningBalancesAction: vi.fn(),
  confirmOpeningImportAction: vi.fn(async () => ({ saved: 1, skipped: 0, failed: 0, failures: [] })),
}));

const { OpeningImportDialog } = await import("@/features/leave-balance/components/opening-import-dialog");
const { confirmOpeningImportAction } = await import("@/features/leave-balance/actions/leave-opening-actions");

const PREVIEW = {
  asOn: "2026-12-31",
  valid: [{ rowNo: 4, empNo: 4516, employmentId: 10, leaveTypeId: 1, leaveTypeCode: "CL", days: "5.0", warning: null }],
  skipped: [],
  problems: [{ rowNo: 5, empNo: "9999", leaveTypeCode: "CL", message: "Emp No 9999 was not found." }],
  counts: { valid: 1, skipped: 0, problems: 1, employees: 1 },
};
const xlsx = (name = "balances.xlsx", size = 100) => new File([new Uint8Array(size)], name);

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: PREVIEW }) }));
});

async function openDialog(user, props = {}) {
  render(<OpeningImportDialog templateHref="/api/leave/opening/template?departmentId=1" note="Opening balance from old system" {...props} />);
  await user.click(screen.getByRole("button", { name: /Excel/ }));
}

describe("OpeningImportDialog", () => {
  it("disables Download template until a department is chosen", async () => {
    const user = userEvent.setup();
    await openDialog(user, { templateHref: null });
    expect(screen.getByRole("button", { name: /Download template/ }).disabled).toBe(true);
    expect(screen.getByText("Choose a department first.")).toBeTruthy();
  });

  it("links the template download when a department is chosen", async () => {
    const user = userEvent.setup();
    await openDialog(user);
    expect(screen.getByRole("link", { name: /Download template/ }).getAttribute("href")).toBe("/api/leave/opening/template?departmentId=1");
  });

  it("refuses a file that is not .xlsx and one over 2 MB before uploading", async () => {
    const user = userEvent.setup({ applyAccept: false });
    await openDialog(user);
    const input = screen.getByLabelText(/Filled file/);
    await user.upload(input, new File(["a,b"], "balances.csv"));
    expect(await screen.findByText("Choose an Excel file (.xlsx).")).toBeTruthy();
    await user.upload(input, xlsx("big.xlsx", 2 * 1024 * 1024 + 1));
    expect(await screen.findByText("The file is larger than 2 MB.")).toBeTruthy();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("confirms a large file in batches of 2,000 balances and adds the results up", async () => {
    const many = Array.from({ length: 4500 }, (_, i) => ({ rowNo: i + 4, empNo: 1000 + i, employmentId: 1000 + i, leaveTypeId: 1, leaveTypeCode: "CL", days: "1.0", warning: null }));
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: { ...PREVIEW, valid: many, problems: [], counts: { valid: 4500, skipped: 0, problems: 0, employees: 4500 } } }) }));
    confirmOpeningImportAction.mockImplementation(async ({ rows }) => ({ saved: rows.length, skipped: 0, failed: 0, failures: [] }));
    const user = userEvent.setup();
    await openDialog(user);
    await user.upload(screen.getByLabelText(/Filled file/), xlsx());
    await user.click(screen.getByRole("button", { name: /Check file/ }));
    await user.click(await screen.findByRole("button", { name: /Confirm \(4500\)/ }));
    await waitFor(() => expect(confirmOpeningImportAction).toHaveBeenCalledTimes(3));
    expect(confirmOpeningImportAction.mock.calls.map(([arg]) => arg.rows.length)).toEqual([2000, 2000, 500]);
    expect(Object.keys(confirmOpeningImportAction.mock.calls[0][0].rows[0]).sort()).toEqual(["days", "employmentId", "leaveTypeId"]);
    expect(await screen.findByText(/4500 saved, 0 already recorded, 0 not saved/)).toBeTruthy();
  });

  it("shows the preview counts and the problem rows, and Confirm sends only the valid rows", async () => {
    const user = userEvent.setup();
    await openDialog(user);
    await user.upload(screen.getByLabelText(/Filled file/), xlsx());
    await user.click(screen.getByRole("button", { name: /Check file/ }));
    expect(await screen.findByText(/1 balances for 1 employees will be saved/)).toBeTruthy();
    expect(screen.getByText("Emp No 9999 was not found.")).toBeTruthy();
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/leave/opening/preview", expect.objectContaining({ method: "POST" }));
    await user.click(screen.getByRole("button", { name: /Confirm \(1\)/ }));
    await waitFor(() => expect(confirmOpeningImportAction).toHaveBeenCalledTimes(1));
    expect(confirmOpeningImportAction).toHaveBeenCalledWith({ asOn: "2026-12-31", note: "Opening balance from old system", rows: [{ employmentId: 10, leaveTypeId: 1, days: "5.0" }] });
    expect(await screen.findByText(/1 saved, 0 already recorded, 0 not saved/)).toBeTruthy();
  });
});
