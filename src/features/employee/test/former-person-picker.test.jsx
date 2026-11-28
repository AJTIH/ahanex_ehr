// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("@/features/employee/actions/employee-actions", () => ({ searchFormerPersonsAction: vi.fn() }));

const actions = await import("@/features/employee/actions/employee-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { FormerPersonPicker } = await import("@/features/employee/components/former-person-picker");

const ASHA = { personId: 7, name: "Asha Menon", lastEmpNo: "E1234", lastStage: "CONTRACT", lastEndedOn: "2026-03-31" };
const BINU = { personId: 8, name: "Binu Nair", lastEmpNo: "E1300", lastStage: "TRAINEE", lastEndedOn: "2026-01-15" };
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const box = () => screen.getByPlaceholderText("Search by name or Emp No (optional)");
const searchButton = () => screen.getByRole("button", { name: "Search" });

beforeEach(() => vi.clearAllMocks());

describe("FormerPersonPicker", () => {
  it("needs at least two characters before it can search", async () => {
    const user = setup();
    render(<FormerPersonPicker onPick={vi.fn()} />);
    expect(isDisabled(searchButton())).toBe(true);
    await user.type(box(), "a");
    expect(isDisabled(searchButton())).toBe(true);
    await user.type(box(), "s");
    expect(isDisabled(searchButton())).toBe(false);
  });

  it("searches with the typed text and lists who left", async () => {
    const user = setup();
    actions.searchFormerPersonsAction.mockResolvedValue([ASHA, BINU]);
    render(<FormerPersonPicker onPick={vi.fn()} />);
    await user.type(box(), "as");
    await user.click(searchButton());
    expect(actions.searchFormerPersonsAction).toHaveBeenCalledWith("as");
    expect(await screen.findByRole("button", { name: /Asha Menon · last Emp No E1234 · Contract · left 2026-03-31/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Binu Nair/ })).toBeTruthy();
  });

  it("Enter searches without submitting the surrounding form", async () => {
    const user = setup();
    const onSubmit = vi.fn((event) => event.preventDefault());
    actions.searchFormerPersonsAction.mockResolvedValue([]);
    render(<form onSubmit={onSubmit}><FormerPersonPicker onPick={vi.fn()} /></form>);
    await user.type(box(), "zz{Enter}");
    await waitFor(() => expect(actions.searchFormerPersonsAction).toHaveBeenCalledWith("zz"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("says so when nobody who left matches", async () => {
    const user = setup();
    actions.searchFormerPersonsAction.mockResolvedValue([]);
    render(<FormerPersonPicker onPick={vi.fn()} />);
    await user.type(box(), "zz");
    await user.click(searchButton());
    expect((await screen.findByRole("status")).textContent).toBe("No one who left matches.");
  });

  it("choosing a person reports them and their name, shows the choice and hides the list", async () => {
    const user = setup();
    const onPick = vi.fn();
    const onName = vi.fn();
    actions.searchFormerPersonsAction.mockResolvedValue([ASHA, BINU]);
    render(<FormerPersonPicker onPick={onPick} onName={onName} />);
    await user.type(box(), "as");
    await user.click(searchButton());
    await user.click(await screen.findByRole("button", { name: /Asha Menon/ }));
    expect(onPick).toHaveBeenCalledWith(ASHA);
    expect(onName).toHaveBeenCalledWith("Asha Menon");
    expect(screen.queryByRole("button", { name: /Binu Nair/ })).toBeNull();
    expect(screen.getByText(/Asha Menon · last Emp No E1234 · Contract · left 2026-03-31/)).toBeTruthy();
    expect(screen.queryByPlaceholderText("Search by name or Emp No (optional)")).toBeNull();
  });

  it("clearing the choice tells the form there is no person and brings the search back", async () => {
    const user = setup();
    const onPick = vi.fn();
    actions.searchFormerPersonsAction.mockResolvedValue([ASHA]);
    render(<FormerPersonPicker onPick={onPick} />);
    await user.type(box(), "as");
    await user.click(searchButton());
    await user.click(await screen.findByRole("button", { name: /Asha Menon/ }));
    await user.click(screen.getByRole("button", { name: "Clear the chosen person" }));
    expect(onPick).toHaveBeenLastCalledWith(null);
    expect(box()).toBeTruthy();
  });

  it("shows the server's message when the search fails", async () => {
    const user = setup();
    actions.searchFormerPersonsAction.mockResolvedValue(actionError(errors.forbidden("You may not search former employees.")));
    render(<FormerPersonPicker onPick={vi.fn()} />);
    await user.type(box(), "as");
    await user.click(searchButton());
    expect((await screen.findByRole("alert")).textContent).toBe("You may not search former employees.");
  });
});
