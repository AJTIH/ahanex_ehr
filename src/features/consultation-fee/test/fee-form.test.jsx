// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/consultation-fee/actions/fee-actions", () => ({ setFeeAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { setFeeAction } = await import("@/features/consultation-fee/actions/fee-actions");
const { notifySaved } = await import("@/lib/notify");
const { FeeForm } = await import("@/features/consultation-fee/components/fee-form");
const { FeeTypeTabs } = await import("@/features/consultation-fee/components/fee-type-tabs");
const { feeFormResolver, toFeePayload, EMPTY_VALUES } = await import("@/features/consultation-fee/components/fee-form-payload");

const options = { doctors: [{ id: 4, name: "Dr. A. Kumar" }], categories: [{ id: 1, name: "General" }, { id: 3, name: "Staff" }] };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("toFeePayload and feeFormResolver", () => {
  const values = (patch = {}) => ({ ...EMPTY_VALUES, amount: "300", effectiveFrom: "2026-12-01", ...patch });

  it("turns All into no doctor and no category", () => {
    expect(toFeePayload(values())).toEqual({ feeType: "CONSULTATION_NEW", doctorId: null, categoryId: null, amount: "300", effectiveFrom: "2026-12-01" });
    expect(toFeePayload(values({ doctorId: "4", categoryId: "3" }))).toMatchObject({ doctorId: "4", categoryId: "3" });
  });

  it("drops the doctor for the registration fee, whatever the box holds", () => {
    expect(toFeePayload(values({ feeType: "REGISTRATION", doctorId: "4" })).doctorId).toBeNull();
  });

  it("validates with the server's messages", async () => {
    expect((await feeFormResolver(values())).errors).toEqual({});
    const { errors } = await feeFormResolver(values({ amount: "abc", effectiveFrom: "" }));
    expect(errors.amount.message).toContain("Enter an amount");
    expect(errors.effectiveFrom.message).toBe("Enter the date the fee starts.");
  });
});

describe("FeeForm", () => {
  it("shows the field errors and does not submit a blank amount", async () => {
    const user = userEvent.setup();
    render(<FeeForm options={options} today="2026-12-01" />);
    await user.click(screen.getByRole("button", { name: "Set fee" }));
    expect(await screen.findByText(/Enter an amount/)).toBeTruthy();
    expect(setFeeAction).not.toHaveBeenCalled();
  });

  it("sets a fee for all doctors and categories and goes back to that fee's list", async () => {
    setFeeAction.mockResolvedValue({ id: 11 });
    const user = userEvent.setup();
    render(<FeeForm options={options} today="2026-12-01" />);
    await user.type(screen.getByLabelText(/Amount/), "300");
    await user.click(screen.getByRole("button", { name: "Set fee" }));
    await waitFor(() => expect(setFeeAction).toHaveBeenCalledWith({ feeType: "CONSULTATION_NEW", doctorId: null, categoryId: null, amount: "300", effectiveFrom: "2026-12-01" }));
    expect(push).toHaveBeenCalledWith("/settings/clinic/fees?type=CONSULTATION_NEW");
    expect(notifySaved).toHaveBeenCalledWith({ entity: "fee", name: "New consultation", isEdit: false });
  });

  it("starts on today and cannot pick an earlier date", () => {
    render(<FeeForm options={options} today="2026-12-01" />);
    const date = screen.getByLabelText(/Starts on/);
    expect(date.value).toBe("2026-12-01");
    expect(date.getAttribute("min")).toBe("2026-12-01");
  });

  it("opens on the fee chosen on the list, and locks the doctor for the registration fee", () => {
    render(<FeeForm options={options} today="2026-12-01" feeType="REGISTRATION" />);
    expect(isDisabled(screen.getByRole("combobox", { name: /Doctor/ }))).toBe(true);
    expect(screen.getByText("The registration fee is the same for every doctor.")).toBeTruthy();
  });

  it("shows a server message such as a duplicate start date", async () => {
    setFeeAction.mockResolvedValue({ __actionError: "A fee for this doctor and category already starts on that date. Choose another date." });
    const user = userEvent.setup();
    render(<FeeForm options={options} today="2026-12-01" />);
    await user.type(screen.getByLabelText(/Amount/), "300");
    await user.click(screen.getByRole("button", { name: "Set fee" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "A fee for this doctor and category already starts on that date. Choose another date.");
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<FeeForm options={options} today="2026-12-01" />);
    expect(isDisabled(screen.getByRole("button", { name: "Set fee" }))).toBe(true);
  });
});

describe("FeeTypeTabs", () => {
  it("links each fee type and marks the current one", () => {
    render(<FeeTypeTabs feeType="REGISTRATION" />);
    expect(screen.getByRole("link", { name: "All" }).getAttribute("href")).toBe("/settings/clinic/fees");
    expect(screen.getByRole("link", { name: "Registration" }).getAttribute("href")).toBe("/settings/clinic/fees?type=REGISTRATION");
    expect(screen.getByRole("link", { name: "Registration" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "New consultation" }).getAttribute("href")).toBe("/settings/clinic/fees?type=CONSULTATION_NEW");
    expect(screen.getByRole("link", { name: "Revisit" })).toBeTruthy();
  });
});
