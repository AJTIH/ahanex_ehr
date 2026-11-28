// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";
import {
  CATEGORY_CHANGE_BALANCE_CHOICES,
  CATEGORY_CHANGE_YEAR_CHOICES,
  COMMON_DATE_SETTING,
  FIRST_CREDIT_CHOICES,
} from "@/features/leave-balance/constants/policy-choices";

vi.mock("@/features/leave-balance/actions/leave-credit-policy-actions", () => ({ saveLeaveCreditPolicyAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { saveLeaveCreditPolicyAction } = await import("@/features/leave-balance/actions/leave-credit-policy-actions");
const { notifySaved, notifyError } = await import("@/lib/notify");
const { LeaveCreditPolicyForm } = await import("@/features/leave-balance/components/leave-credit-policy-form");

const policy = {
  accrualStartDate: "2027-01-01",
  commonYearEnd: "12-31",
  categoryChangeYear: "RESTART",
  categoryChangeBalance: "HR_DECIDES",
  firstCredit: "JOINING_DAY",
};

// The month and day lists are the repo's type-to-filter select (a combobox input); its popover keeps focus for a moment after a pick.
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const monthBox = () => screen.getByRole("combobox", { name: "Month" });
const dayBox = () => screen.getByRole("combobox", { name: "Day of month" });
const radio = (name) => screen.getByRole("radio", { name });

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("LeaveCreditPolicyForm", () => {
  it("shows every choice of the three settings with its explanation and example, the stored one selected", () => {
    render(<LeaveCreditPolicyForm policy={policy} />);
    const groups = [
      { choices: CATEGORY_CHANGE_YEAR_CHOICES, selected: "RESTART" },
      { choices: CATEGORY_CHANGE_BALANCE_CHOICES, selected: "HR_DECIDES" },
      { choices: FIRST_CREDIT_CHOICES, selected: "JOINING_DAY" },
    ];
    expect(groups.flatMap((group) => group.choices)).toHaveLength(7);
    for (const { choices, selected } of groups) {
      for (const choice of choices) {
        expect(isChecked(radio(choice.label)), choice.value).toBe(choice.value === selected);
        expect(screen.getByText(choice.description), choice.value).toBeTruthy();
        expect(screen.getByText(choice.example), choice.value).toBeTruthy();
        expect(choice.example.startsWith("Example: ")).toBe(true);
      }
    }
  });

  it("uses the wording of the design document for a few choices", () => {
    render(<LeaveCreditPolicyForm policy={policy} />);
    expect(radio("Start a new leave year from the new term")).toBeTruthy();
    expect(radio("HR decides case by case")).toBeTruthy();
    expect(radio("Lapse everything automatically")).toBeTruthy();
    expect(radio("After the first full month")).toBeTruthy();
    expect(screen.getByText("Example: Anu's 3 days move over by themselves.")).toBeTruthy();
    expect(screen.getByText("Example: Ravi joins on 20 March; his first credit arrives on 20 April.")).toBeTruthy();
  });

  it("shows the stored common date, accrual start date and the explanations around them", () => {
    render(<LeaveCreditPolicyForm policy={policy} />);
    expect(monthBox().value).toBe("December");
    expect(dayBox().value).toBe("31");
    expect(screen.getByLabelText("Accrual start date").value).toBe("2027-01-01");
    expect(screen.getByText(COMMON_DATE_SETTING.description)).toBeTruthy();
    expect(screen.getByText(COMMON_DATE_SETTING.example)).toBeTruthy();
    expect(screen.getByText(COMMON_DATE_SETTING.monthHint)).toBeTruthy();
  });

  it("points to the Year basis field of the leave types", () => {
    render(<LeaveCreditPolicyForm policy={policy} />);
    expect(screen.getByRole("link", { name: "Open leave types" }).getAttribute("href")).toBe("/settings/hrm/leave-types");
  });

  it("saves the changed carry-forward choice with the other current values and tells the user", async () => {
    saveLeaveCreditPolicyAction.mockResolvedValue({ ...policy, categoryChangeBalance: "CARRY_ALL" });
    const user = setup();
    render(<LeaveCreditPolicyForm policy={policy} />);
    await user.click(radio("Carry forward everything automatically"));
    expect(isChecked(radio("Carry forward everything automatically"))).toBe(true);
    expect(isChecked(radio("HR decides case by case"))).toBe(false);
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(saveLeaveCreditPolicyAction).toHaveBeenCalledWith({ ...policy, categoryChangeBalance: "CARRY_ALL" }));
    expect(notifySaved).toHaveBeenCalled();
  });

  it("saves a changed month and a changed day as MM-DD", async () => {
    saveLeaveCreditPolicyAction.mockResolvedValue({});
    const user = setup();
    render(<LeaveCreditPolicyForm policy={policy} />);
    await user.click(monthBox());
    await user.click(screen.getByRole("button", { name: "March" }));
    expect(monthBox().value).toBe("March");
    expect(dayBox().value).toBe("31");
    await user.click(dayBox());
    await user.click(screen.getByRole("button", { name: "15" }));
    expect(dayBox().value).toBe("15");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(saveLeaveCreditPolicyAction).toHaveBeenCalledWith({ ...policy, commonYearEnd: "03-15" }));
  });

  it("offers only the days a month has: choosing February moves the day 31 to 28, and 29, 30 and 31 cannot be picked", async () => {
    saveLeaveCreditPolicyAction.mockResolvedValue({});
    const user = setup();
    render(<LeaveCreditPolicyForm policy={policy} />);
    await user.click(monthBox());
    await user.click(screen.getByRole("button", { name: "February" }));
    expect(monthBox().value).toBe("February");
    expect(dayBox().value).toBe("28");
    await user.click(dayBox());
    expect(screen.getByRole("button", { name: "28" })).toBeTruthy();
    for (const day of ["29", "30", "31"]) expect(screen.queryByRole("button", { name: day }), day).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(saveLeaveCreditPolicyAction).toHaveBeenCalledWith({ ...policy, commonYearEnd: "02-28" }));
  });

  it("shows a shadcn FieldError for an empty accrual start date and does not submit", async () => {
    const user = setup();
    render(<LeaveCreditPolicyForm policy={policy} />);
    fireEvent.change(screen.getByLabelText("Accrual start date"), { target: { value: "" } });
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(slotOf(await screen.findByText("Enter a valid date."))).toBe("field-error");
    expect(saveLeaveCreditPolicyAction).not.toHaveBeenCalled();
    expect(notifySaved).not.toHaveBeenCalled();
  });

  it("refuses an accrual start date outside 2000 to 2100 with a message on the field", async () => {
    const user = setup();
    render(<LeaveCreditPolicyForm policy={policy} />);
    fireEvent.change(screen.getByLabelText("Accrual start date"), { target: { value: "1999-12-31" } });
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("The date must be between 2000 and 2100.")).toBeTruthy();
    expect(saveLeaveCreditPolicyAction).not.toHaveBeenCalled();
  });

  it("shows the reason when the save is refused", async () => {
    saveLeaveCreditPolicyAction.mockRejectedValue(new Error("You do not have permission."));
    const user = setup();
    render(<LeaveCreditPolicyForm policy={policy} />);
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect((await screen.findByRole("alert")).textContent).toBe("You do not have permission.");
    expect(notifyError).toHaveBeenCalled();
    expect(notifySaved).not.toHaveBeenCalled();
  });

  describe("locked (leave credits already posted)", () => {
    const NOTICE =
      "Locked: leave credits have already been posted, so these settings (the common year end, what happens at a category change, and when the first credit lands) can no longer be changed.";

    it("disables the common year end, the category-change year and the first credit, and says why", () => {
      render(<LeaveCreditPolicyForm policy={policy} locked />);
      expect(screen.getByText(NOTICE)).toBeTruthy();
      expect(isDisabled(monthBox())).toBe(true);
      expect(isDisabled(dayBox())).toBe(true);
      for (const choice of [...CATEGORY_CHANGE_YEAR_CHOICES, ...FIRST_CREDIT_CHOICES]) expect(isDisabled(radio(choice.label)), choice.value).toBe(true);
      // the stored values stay visible
      expect(monthBox().value).toBe("December");
      expect(isChecked(radio("Start a new leave year from the new term"))).toBe(true);
    });

    it("keeps the category-change balance and the accrual start date editable, with the Save button", () => {
      render(<LeaveCreditPolicyForm policy={policy} locked />);
      for (const choice of CATEGORY_CHANGE_BALANCE_CHOICES) expect(isDisabled(radio(choice.label)), choice.value).toBe(false);
      expect(isDisabled(screen.getByLabelText("Accrual start date"))).toBe(false);
      expect(screen.getByRole("button", { name: "Save settings" })).toBeTruthy();
    });

    it("still submits the unchanged locked values with the edited ones", async () => {
      saveLeaveCreditPolicyAction.mockResolvedValue({ ...policy, categoryChangeBalance: "LAPSE_ALL" });
      const user = setup();
      render(<LeaveCreditPolicyForm policy={policy} locked />);
      await user.click(radio("Lapse everything automatically"));
      await user.click(screen.getByRole("button", { name: "Save settings" }));
      await waitFor(() =>
        expect(saveLeaveCreditPolicyAction).toHaveBeenCalledWith({
          accrualStartDate: "2027-01-01",
          commonYearEnd: "12-31",
          categoryChangeYear: "RESTART",
          categoryChangeBalance: "LAPSE_ALL",
          firstCredit: "JOINING_DAY",
        }),
      );
    });

    it("shows no notice when not locked", () => {
      render(<LeaveCreditPolicyForm policy={policy} />);
      expect(screen.queryByText(NOTICE)).toBeNull();
      expect(isDisabled(monthBox())).toBe(false);
    });
  });

  it("is read only without the Edit right: every control is disabled and there is no Save button", () => {
    render(<LeaveCreditPolicyForm policy={policy} readOnly />);
    for (const choice of [...CATEGORY_CHANGE_YEAR_CHOICES, ...CATEGORY_CHANGE_BALANCE_CHOICES, ...FIRST_CREDIT_CHOICES]) {
      expect(isDisabled(radio(choice.label)), choice.value).toBe(true);
    }
    expect(isDisabled(monthBox())).toBe(true);
    expect(isDisabled(dayBox())).toBe(true);
    expect(isDisabled(screen.getByLabelText("Accrual start date"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
  });
});
