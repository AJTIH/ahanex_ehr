// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled } from "../../../../test-support/dom.js";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/features/bis/actions/bis-fetch-actions", () => ({ requestBisFetchAction: vi.fn(), saveBisFetchSettingsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyWarning: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const { requestBisFetchAction, saveBisFetchSettingsAction } = await import("@/features/bis/actions/bis-fetch-actions");
const { notifySaved, notifyError, notifyWarning } = await import("@/lib/notify");
const { toast } = await import("sonner");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { FetchSettingsDialog } = await import("@/features/bis/components/fetch-settings-dialog");
const { FetchNowDialog } = await import("@/features/bis/components/fetch-now-dialog");

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const SCHEDULE = { enabled: true, time: "01:30", recheckDays: 3 };
const DATASETS = [
  { code: "connectivity-check", label: "Oracle connectivity check", mode: "snapshot" },
  { code: "pharmacy-sales", label: "Pharmacy sales", mode: "incremental" },
];

beforeEach(() => vi.clearAllMocks());

describe("FetchSettingsDialog", () => {
  async function openIt(user, schedule = SCHEDULE) {
    render(<FetchSettingsDialog schedule={schedule} />);
    await user.click(screen.getByRole("button", { name: "Edit schedule" }));
    await screen.findByText("Nightly fetch");
  }

  it("starts from the stored schedule", async () => {
    await openIt(setup());
    expect(isChecked(screen.getByRole("checkbox", { name: "Fetch automatically every night" }))).toBe(true);
    expect(screen.getByLabelText("Start at").value).toBe("01:30");
    expect(screen.getByLabelText("Re-check earlier days").value).toBe("3");
  });

  it("the time and days are disabled while the nightly fetch is switched off", async () => {
    await openIt(setup(), { ...SCHEDULE, enabled: false });
    expect(isDisabled(screen.getByLabelText("Start at"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Re-check earlier days"))).toBe(true);
  });

  it("saves the schedule, says so, closes and refreshes", async () => {
    saveBisFetchSettingsAction.mockResolvedValue({ ok: true });
    const user = setup();
    await openIt(user);
    const days = screen.getByLabelText("Re-check earlier days");
    await user.clear(days);
    await user.type(days, "5");
    await user.click(screen.getByRole("button", { name: "Save schedule" }));
    await waitFor(() => expect(saveBisFetchSettingsAction).toHaveBeenCalledWith({ nightlyEnabled: true, nightlyTime: "01:30", recheckDays: "5" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(notifySaved).toHaveBeenCalledWith({ entity: "fetch schedule", isEdit: true });
  });

  it("keeps the dialog open and shows the server's message on a refusal", async () => {
    saveBisFetchSettingsAction.mockResolvedValue(actionError(errors.forbidden("You may not change the schedule.")));
    const user = setup();
    await openIt(user);
    await user.click(screen.getByRole("button", { name: "Save schedule" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You may not change the schedule.");
    expect(notifyError).toHaveBeenCalledWith("Schedule not saved", "You may not change the schedule.");
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("FetchNowDialog", () => {
  async function openIt(user, props = {}) {
    render(<FetchNowDialog datasets={DATASETS} {...props} />);
    await user.click(screen.getByRole("button", { name: props.label ?? "Fetch now" }));
    await screen.findByText("Fetch data from Oracle");
  }

  it("defaults to all datasets, since the last success", async () => {
    await openIt(setup());
    expect(screen.getByRole("combobox", { name: "Dataset" }).textContent).toContain("All enabled datasets");
    expect(isChecked(screen.getByRole("radio", { name: "Everything since the last successful fetch" }))).toBe(true);
    expect(screen.queryByLabelText("From")).toBeNull();
  });

  it("choosing 'A date range' shows the from and to dates", async () => {
    const user = setup();
    await openIt(user);
    await user.click(screen.getByRole("radio", { name: "A date range" }));
    expect(screen.getByLabelText("From")).toBeTruthy();
    expect(screen.getByLabelText("To (inclusive)")).toBeTruthy();
  });

  it("a snapshot dataset needs no dates", async () => {
    await openIt(setup(), { dataset: DATASETS[0] });
    expect(screen.getByText(/This dataset is a snapshot/)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "A date range" })).toBeNull();
  });

  it("queues the fetch, announces it, closes and refreshes", async () => {
    requestBisFetchAction.mockResolvedValue({ queued: ["Pharmacy sales"], skipped: [] });
    const user = setup();
    await openIt(user, { dataset: DATASETS[1] });
    await user.click(screen.getByRole("button", { name: "Queue fetch" }));
    await waitFor(() => expect(requestBisFetchAction).toHaveBeenCalledWith(expect.objectContaining({ datasetCode: "pharmacy-sales", mode: "since_last_success" })));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Fetch queued", expect.anything()));
    expect(refresh).toHaveBeenCalled();
    expect(notifyWarning).not.toHaveBeenCalled();
  });

  it("warns about a dataset that was already waiting", async () => {
    requestBisFetchAction.mockResolvedValue({ queued: [], skipped: ["Pharmacy sales"] });
    const user = setup();
    await openIt(user, { dataset: DATASETS[1] });
    await user.click(screen.getByRole("button", { name: "Queue fetch" }));
    await waitFor(() => expect(notifyWarning).toHaveBeenCalledWith("Already waiting or running", expect.stringContaining("Pharmacy sales")));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("shows the server's message and stays open when the fetch is refused", async () => {
    requestBisFetchAction.mockResolvedValue(actionError(errors.validation("That date range is in the future.")));
    const user = setup();
    await openIt(user, { dataset: DATASETS[1] });
    await user.click(screen.getByRole("button", { name: "Queue fetch" }));
    expect((await screen.findByRole("alert")).textContent).toContain("That date range is in the future.");
    expect(notifyError).toHaveBeenCalledWith("Fetch not queued", "That date range is in the future.");
    expect(refresh).not.toHaveBeenCalled();
  });
});
