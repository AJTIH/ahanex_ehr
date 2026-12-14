// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/store-map/actions/store-map-actions", () => ({ setStoreMapAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { setStoreMapAction } = await import("@/features/store-map/actions/store-map-actions");
const { notifySaved } = await import("@/lib/notify");
const { StoreMapForm } = await import("@/features/store-map/components/store-map-form");

const STORES = [
  { id: 1, name: "Main Pharmacy" },
  { id: 2, name: "Ward Store" },
];
const PROPS = { moduleCode: "IP_MEDICINES", moduleLabel: "IP medicines", stores: STORES };
const defaultSelect = () => screen.getByRole("combobox", { name: /Default store/ });

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("StoreMapForm", () => {
  it("refuses a save with no store ticked and does not call the action", async () => {
    const user = userEvent.setup();
    render(<StoreMapForm {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Choose at least one store.")).toBeTruthy();
    expect(setStoreMapAction).not.toHaveBeenCalled();
  });

  it("saves the ticked stores with the current default and returns to the list", async () => {
    setStoreMapAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<StoreMapForm {...PROPS} mapped={[{ departmentId: 1, isDefault: true }]} />);
    await user.click(screen.getByRole("checkbox", { name: "Ward Store" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/settings/inventory/store-map"));
    expect(setStoreMapAction).toHaveBeenCalledWith({ moduleCode: "IP_MEDICINES", departmentIds: [1, 2], defaultDepartmentId: 1 });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "store map", name: "IP medicines", isEdit: true });
  });

  it("unticking the default store clears the default and blocks the save", async () => {
    const user = userEvent.setup();
    render(<StoreMapForm {...PROPS} mapped={[{ departmentId: 1, isDefault: true }, { departmentId: 2, isDefault: false }]} />);
    expect(defaultSelect().textContent).toContain("Main Pharmacy");
    await user.click(screen.getByRole("checkbox", { name: "Main Pharmacy" }));
    expect(defaultSelect().textContent).not.toContain("Main Pharmacy");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Choose the default store.")).toBeTruthy();
    expect(setStoreMapAction).not.toHaveBeenCalled();
  });

  it("the default Select lists only the ticked stores", async () => {
    const user = userEvent.setup();
    render(<StoreMapForm {...PROPS} mapped={[{ departmentId: 2, isDefault: true }]} />);
    await user.click(defaultSelect());
    expect(await screen.findByRole("option", { name: "Ward Store" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Main Pharmacy" })).toBeNull();
  });

  it("leaves out a mapped store that is no longer eligible, says so, and submits only the eligible one", async () => {
    setStoreMapAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(
      <StoreMapForm
        {...PROPS}
        mapped={[
          { departmentId: 1, departmentName: "Main Pharmacy", isDefault: true },
          { departmentId: 9, departmentName: "Old Store", isDefault: false },
        ]}
      />,
    );
    expect(screen.getByRole("checkbox", { name: "Main Pharmacy" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Ward Store" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/Old Store is no longer an active store/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(setStoreMapAction).toHaveBeenCalledWith({ moduleCode: "IP_MEDICINES", departmentIds: [1], defaultDepartmentId: 1 }));
  });

  it("a default that was the dropped store is cleared, so the user must choose again", async () => {
    const user = userEvent.setup();
    render(
      <StoreMapForm
        {...PROPS}
        mapped={[
          { departmentId: 1, departmentName: "Main Pharmacy", isDefault: false },
          { departmentId: 9, departmentName: "Old Store", isDefault: true },
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Choose the default store.")).toBeTruthy();
    expect(setStoreMapAction).not.toHaveBeenCalled();
  });

  it("read-only: every checkbox and the default Select are disabled and there is no save button", () => {
    render(<StoreMapForm {...PROPS} mapped={[{ departmentId: 1, isDefault: true }]} readOnly />);
    for (const name of ["Main Pharmacy", "Ward Store"]) expect(isDisabled(screen.getByRole("checkbox", { name }))).toBe(true);
    expect(isDisabled(defaultSelect())).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
