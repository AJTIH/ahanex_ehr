// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("@/features/employee/actions/probation-actions", () => ({ extendProbationOnRequestAction: vi.fn() }));

const actions = await import("@/features/employee/actions/probation-actions");
const { toast } = await import("sonner");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { addDays, campusToday } = await import("@/features/employee/rules/termRules");
const { ProbationExtendCard, ProbationRequestFacts } = await import("@/features/employee/components/probation-request-panels");

const today = campusToday();
const probation = (patch = {}) => ({
  startedOn: addDays(today, -170),
  endsOn: addDays(today, 5),
  extensionDays: 0,
  confirmedOn: null,
  midReview: { doneOn: "2026-08-30" },
  finalReview: { doneOn: null },
  ...patch,
});

beforeEach(() => vi.clearAllMocks());

describe("ProbationRequestFacts", () => {
  it("shows the start date, the end date, the days left and the reviews for the approver", () => {
    render(<ProbationRequestFacts probation={probation()} />);
    expect(screen.getByText("Start date")).toBeTruthy();
    expect(screen.getByText(addDays(today, -170))).toBeTruthy();
    expect(screen.getByText(addDays(today, 5))).toBeTruthy();
    expect(screen.getByText("5 days to go")).toBeTruthy();
    expect(screen.getByText("Mid 2026-08-30 · Final not recorded")).toBeTruthy();
  });

  it("says overdue, and the extension, when the probation is over and was extended", () => {
    render(<ProbationRequestFacts probation={probation({ endsOn: addDays(today, -3), extensionDays: 30 })} />);
    expect(screen.getByText("3 days overdue")).toBeTruthy();
    expect(screen.getByText(/extended by 30 days/)).toBeTruthy();
  });

  it("shows the confirmation instead of a countdown once confirmed", () => {
    render(<ProbationRequestFacts probation={probation({ confirmedOn: "2026-11-20" })} />);
    expect(screen.getByText("Confirmed on 2026-11-20")).toBeTruthy();
  });
});

describe("ProbationExtendCard", () => {
  const fill = async (user, days = "30") => {
    await user.type(screen.getByLabelText("Days to extend"), days);
    await user.click(screen.getByLabelText("Reason"));
    await user.click(await screen.findByRole("option", { name: "A review is still pending" }));
  };

  it("extends with the days, the reason and the note as typed, then refreshes", async () => {
    actions.extendProbationOnRequestAction.mockResolvedValue({ requestId: 90, status: "RETURNED" });
    const user = userEvent.setup();
    render(<ProbationExtendCard assignmentId={5} />);
    await fill(user);
    await user.type(screen.getByLabelText("Note (optional)"), "needs more time");
    await user.click(screen.getByRole("button", { name: /Extend probation and return the request/ }));
    await waitFor(() => expect(actions.extendProbationOnRequestAction).toHaveBeenCalledWith(5, { days: 30, reasonCode: "REVIEW_PENDING", note: "needs more time" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(refresh).toHaveBeenCalled();
  });

  it("shows the server's refusal and does not refresh", async () => {
    actions.extendProbationOnRequestAction.mockResolvedValue(actionError(errors.validation("Probation can be extended by at most 60 days in all (30 already used).")));
    const user = userEvent.setup();
    render(<ProbationExtendCard assignmentId={5} />);
    await fill(user, "31");
    await user.click(screen.getByRole("button", { name: /Extend probation and return the request/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/at most 60 days in all \(30 already used\)/); // the card's help text says it too, so look at the alert
    expect(refresh).not.toHaveBeenCalled();
  });
});
