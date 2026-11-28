// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("@/features/employee/actions/employee-actions", () => ({ searchLocalitiesAction: vi.fn() }));

const actions = await import("@/features/employee/actions/employee-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { LocalityPicker } = await import("@/features/employee/components/locality-picker");

const KOTTAYAM = { id: 1, name: "Kottayam", pincode: "686001", district: "Kottayam", state: "Kerala", nation: "India" };
const NO_PIN = { id: 2, name: "Ettumanoor", pincode: null, district: "Kottayam", state: "Kerala", nation: "India" };
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const props = (patch = {}) => ({ id: "region", label: "Present region", value: null, onPick: vi.fn(), ...patch });
const box = () => screen.getByPlaceholderText("Type at least 2 letters of the area or post office");
const searchButton = () => screen.getByRole("button", { name: "Search" });

beforeEach(() => vi.clearAllMocks());

describe("LocalityPicker", () => {
  it("has a labelled search box and needs two characters", async () => {
    const user = setup();
    render(<LocalityPicker {...props()} />);
    expect(screen.getByLabelText("Present region")).toBeTruthy();
    expect(isDisabled(searchButton())).toBe(true);
    await user.type(box(), "ko");
    expect(isDisabled(searchButton())).toBe(false);
  });

  it("searches and lists the regions with district, state and PIN code", async () => {
    const user = setup();
    actions.searchLocalitiesAction.mockResolvedValue([KOTTAYAM, NO_PIN]);
    render(<LocalityPicker {...props()} />);
    await user.type(box(), "ko");
    await user.click(searchButton());
    expect(actions.searchLocalitiesAction).toHaveBeenCalledWith("ko");
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0].textContent).toContain("Kottayam · Kottayam · Kerala · 686001");
    expect(options[1].textContent).not.toContain("null");
  });

  it("Enter searches and does not submit the form", async () => {
    const user = setup();
    const onSubmit = vi.fn((event) => event.preventDefault());
    actions.searchLocalitiesAction.mockResolvedValue([]);
    render(<form onSubmit={onSubmit}><LocalityPicker {...props()} /></form>);
    await user.type(box(), "ko{Enter}");
    await waitFor(() => expect(actions.searchLocalitiesAction).toHaveBeenCalledWith("ko"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("says when no region is found", async () => {
    const user = setup();
    actions.searchLocalitiesAction.mockResolvedValue([]);
    render(<LocalityPicker {...props()} />);
    await user.type(box(), "zz");
    await user.click(searchButton());
    expect(await screen.findByText("No region found.")).toBeTruthy();
  });

  it("choosing a region reports it and closes the list", async () => {
    const user = setup();
    const onPick = vi.fn();
    actions.searchLocalitiesAction.mockResolvedValue([KOTTAYAM]);
    render(<LocalityPicker {...props({ onPick })} />);
    await user.type(box(), "ko");
    await user.click(searchButton());
    await user.click(await screen.findByRole("option"));
    expect(onPick).toHaveBeenCalledWith(KOTTAYAM);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("shows the chosen region read-only with all its parts, and clearing reports null", async () => {
    const user = setup();
    const onPick = vi.fn();
    render(<LocalityPicker {...props({ value: KOTTAYAM, onPick })} />);
    expect(screen.getByText("Kottayam", { selector: ".font-medium" })).toBeTruthy();
    expect(screen.getByText(/Kerala · India · 686001/)).toBeTruthy();
    expect(screen.queryByPlaceholderText("Type at least 2 letters of the area or post office")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear the present region" }));
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it("omits the PIN code when the locality has none", () => {
    render(<LocalityPicker {...props({ value: NO_PIN })} />);
    expect(screen.getByText(/Kerala · India$/)).toBeTruthy();
  });

  it("cannot be cleared or searched while disabled", () => {
    const { unmount } = render(<LocalityPicker {...props({ value: KOTTAYAM, disabled: true })} />);
    expect(screen.queryByRole("button", { name: /Clear/ })).toBeNull();
    unmount();
    render(<LocalityPicker {...props({ disabled: true })} />);
    expect(isDisabled(box())).toBe(true);
    expect(isDisabled(searchButton())).toBe(true);
  });

  it("shows the server's message when the search fails, and a field error", async () => {
    const user = setup();
    actions.searchLocalitiesAction.mockResolvedValue(actionError(errors.forbidden("Not allowed.")));
    render(<LocalityPicker {...props({ error: { message: "Choose a region" } })} />);
    expect(screen.getByText("Choose a region")).toBeTruthy();
    expect(box().getAttribute("aria-invalid")).toBe("true");
    await user.type(box(), "ko");
    await user.click(searchButton());
    expect(await screen.findByText("Not allowed.")).toBeTruthy();
  });
});
