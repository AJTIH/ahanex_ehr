// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { actionError } from "@/lib/action-result";
import { errors } from "@/lib/errors";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyDeleted: vi.fn() }));

const { ProfileListSection } = await import("@/features/profile/components/profile-list-section");
const { notifyError } = await import("@/lib/notify");

const CONFLICT = "This entry was changed by someone else. Reload and try again.";
const T1 = "2026-05-01T10:00:00.000Z";
const ROWS = [
  { id: 1, isActive: true, updatedAt: T1, name: "Lakshmi" },
  { id: 2, isActive: false, updatedAt: T1, name: "Old Entry" },
];
const renderItem = (row) => ({ title: row.name, lines: [`Line about ${row.name}`, null, `Detail of ${row.name}`] });

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
// A one-field stand-in for a section's form: it submits its own text.
const renderForm = ({ row, formId, onSubmit }) => (
  <form id={formId} onSubmit={(event) => { event.preventDefault(); onSubmit({ name: event.currentTarget.elements.name.value }); }}>
    <input name="name" aria-label="Name field" defaultValue={row?.name ?? ""} />
  </form>
);

const onAdd = vi.fn();
const onUpdate = vi.fn();
const onDeactivate = vi.fn();
const onReactivate = vi.fn();
const renderList = (props = {}) =>
  render(
    <ProfileListSection
      id="things"
      title="Things"
      noun="thing"
      rows={ROWS}
      renderItem={renderItem}
      emptyMessage="Nothing listed yet."
      renderForm={renderForm}
      describeRow={(row) => `thing ${row.name}`}
      onAdd={onAdd}
      onUpdate={onUpdate}
      onDeactivate={onDeactivate}
      onReactivate={onReactivate}
      {...props}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of [onAdd, onUpdate, onDeactivate, onReactivate]) fn.mockReset();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("ProfileListSection", () => {
  it("shows the active rows, hides removed ones until 'Show removed' is switched on", async () => {
    const user = setup();
    renderList();
    expect(screen.getByText("Lakshmi")).toBeTruthy();
    expect(screen.queryByText("Old Entry")).toBeNull();
    await user.click(screen.getByRole("switch", { name: /Show removed \(1\)/ }));
    expect(screen.getByText("Old Entry")).toBeTruthy();
    expect(screen.getByText("Removed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restore thing Old Entry" })).toBeTruthy();
  });

  it("lists the entries as a list: a title, its lines of detail (empty lines skipped), a pencil and a trash button each", () => {
    renderList();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("Lakshmi");
    expect(items[0].textContent).toContain("Line about Lakshmi");
    expect(items[0].textContent).toContain("Detail of Lakshmi");
    expect(screen.getAllByText(/Line about|Detail of/)).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Edit thing Lakshmi" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove thing Lakshmi" })).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("columnheader")).toBeNull();
  });

  it("the Add button sits in the card header and is named after the noun", () => {
    renderList();
    expect(screen.getByRole("button", { name: "Add thing" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });

  it("shows the empty message when there is nothing to list", () => {
    renderList({ rows: [] });
    expect(screen.getByText("Nothing listed yet.")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Add/ })).toHaveLength(1);
  });

  it("without the Edit right there is no Add, Edit, Remove or Restore - only the list", async () => {
    const user = setup();
    renderList({ readOnly: true });
    expect(screen.getByText("Lakshmi")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    await user.click(screen.getByRole("switch", { name: /Show removed/ }));
    expect(screen.getByText("Old Entry")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Restore/ })).toBeNull();
  });

  it("Add opens the dialog, saves through onAdd, closes and refreshes the page", async () => {
    onAdd.mockResolvedValue({ id: 5, updatedAt: T1 });
    const user = setup();
    renderList();
    await user.click(screen.getByRole("button", { name: "Add thing" }));
    await user.type(await screen.findByLabelText("Name field"), "New Person");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith({ name: "New Person" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText("Name field")).toBeNull());
  });

  it("Edit sends the row's own token with the values", async () => {
    onUpdate.mockResolvedValue({ id: 1, updatedAt: "2026-05-01T10:05:00.000Z" });
    const user = setup();
    renderList();
    await user.click(screen.getByRole("button", { name: "Edit thing Lakshmi" }));
    const field = await screen.findByLabelText("Name field");
    expect(field.value).toBe("Lakshmi");
    await user.type(field, " K");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(ROWS[0], { name: "Lakshmi K", expectedUpdatedAt: T1 }));
  });

  it("a stale row shows the message with a Reload button that refreshes the page", async () => {
    onUpdate.mockResolvedValue(actionError(errors.conflict(CONFLICT)));
    const user = setup();
    renderList();
    await user.click(screen.getByRole("button", { name: "Edit thing Lakshmi" }));
    await user.type(await screen.findByLabelText("Name field"), "x");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(CONFLICT)).toBeTruthy();
    expect(notifyError).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("any other refusal stays in the dialog and in a toast", async () => {
    onAdd.mockResolvedValue(actionError(errors.conflict("This MRD number is already listed for this person.")));
    const user = setup();
    renderList();
    await user.click(screen.getByRole("button", { name: "Add thing" }));
    await user.type(await screen.findByLabelText("Name field"), "x");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This MRD number is already listed for this person.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    expect(notifyError).toHaveBeenCalledTimes(1);
  });

  it("Remove asks first; 'Keep it' does nothing, 'Remove' sends the row's token", async () => {
    onDeactivate.mockResolvedValue({ id: 1, updatedAt: T1 });
    const user = setup();
    renderList();
    await user.click(screen.getByRole("button", { name: "Remove thing Lakshmi" }));
    expect(await screen.findByText("Remove this thing?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(onDeactivate).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Remove thing Lakshmi" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(onDeactivate).toHaveBeenCalledWith(ROWS[0], { expectedUpdatedAt: T1 }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("Restore brings a removed row back with its token", async () => {
    onReactivate.mockResolvedValue({ id: 2, updatedAt: T1 });
    const user = setup();
    renderList();
    await user.click(screen.getByRole("switch", { name: /Show removed/ }));
    await user.click(screen.getByRole("button", { name: "Restore thing Old Entry" }));
    await waitFor(() => expect(onReactivate).toHaveBeenCalledWith(ROWS[1], { expectedUpdatedAt: T1 }));
  });
});
