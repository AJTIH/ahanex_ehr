// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("@/features/document/actions/document-actions", () => ({ searchDocumentEmployeesAction: vi.fn() }));

const { searchDocumentEmployeesAction } = await import("@/features/document/actions/document-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { EmployeePicker } = await import("@/features/document/components/employee-picker");

const ASHA = { id: 41, employeeNo: "EMP0007", name: "Asha Nair", department: "Human Resources" };
const BINU = { id: 42, employeeNo: "EMP0008", name: "Binu Das", department: null };
const DEBOUNCE = 300;

const onChange = vi.fn();
const show = (props = {}) => render(<EmployeePicker id="ownerEmployeeId" value={null} onChange={onChange} {...props} />);
const input = () => screen.getByPlaceholderText("Search by name or number");
const type = (text) => fireEvent.change(input(), { target: { value: text } });
// Lets the debounce timer fire and the (mocked) server answer settle. The clock is fake, so nothing really waits.
const wait = async (ms = DEBOUNCE) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const results = () => screen.queryByRole("list", { name: "Matching employees" });
// A promise the test settles by hand, to control the order in which two searches answer.
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Only the debounce timer is faked: React's own scheduling (setImmediate / MessageChannel) keeps running for real.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  searchDocumentEmployeesAction.mockResolvedValue([ASHA, BINU]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EmployeePicker — searching", () => {
  it("starts empty: a search field with the given id, no list, nothing asked of the server", async () => {
    show();
    expect(input().id).toBe("ownerEmployeeId");
    expect(input().value).toBe("");
    expect(input().getAttribute("autocomplete")).toBe("off");
    await wait(1000);
    expect(results()).toBeNull();
    expect(searchDocumentEmployeesAction).not.toHaveBeenCalled();
  });

  it("does not search for fewer than two characters (spaces do not count)", async () => {
    show();
    for (const text of ["a", " a ", "  "]) {
      type(text);
      await wait(1000);
    }
    expect(searchDocumentEmployeesAction).not.toHaveBeenCalled();
    expect(results()).toBeNull();
  });

  it("searches from two characters on, after a pause in typing, and shows the matches", async () => {
    show();
    type("as");
    await wait(DEBOUNCE - 1);
    expect(searchDocumentEmployeesAction).not.toHaveBeenCalled(); // still waiting for the pause
    await wait(1);
    expect(searchDocumentEmployeesAction).toHaveBeenCalledTimes(1);
    expect(searchDocumentEmployeesAction).toHaveBeenCalledWith("as");

    const list = results();
    expect(within(list).getAllByRole("button")).toHaveLength(2);
    expect(within(list).getByRole("button", { name: /^Asha Nair/ }).textContent).toBe("Asha NairEMP0007 · Human Resources");
    // No department on file: the number stands alone.
    expect(within(list).getByRole("button", { name: /^Binu Das/ }).textContent).toBe("Binu DasEMP0008");
  });

  it("sends the trimmed text", async () => {
    show();
    type("  ash  ");
    await wait();
    expect(searchDocumentEmployeesAction).toHaveBeenCalledWith("ash");
  });

  it("typing on before the pause searches once, for the last text only", async () => {
    show();
    type("as");
    await wait(200);
    type("ash");
    await wait(200);
    expect(searchDocumentEmployeesAction).not.toHaveBeenCalled();
    type("asha");
    await wait(DEBOUNCE);
    expect(searchDocumentEmployeesAction).toHaveBeenCalledTimes(1);
    expect(searchDocumentEmployeesAction).toHaveBeenCalledWith("asha");
  });

  it("says so when no active employee matches", async () => {
    searchDocumentEmployeesAction.mockResolvedValue([]);
    show();
    type("zz");
    await wait();
    expect(within(results()).getByText("No active employee matches. Add the person in HRM → Employees first.")).toBeTruthy();
    expect(within(results()).queryByRole("button")).toBeNull();
  });

  it("shows the server's message when the search is refused", async () => {
    searchDocumentEmployeesAction.mockResolvedValue(actionError(errors.forbidden("You do not have permission to do this.")));
    show();
    type("as");
    await wait();
    expect(screen.getByRole("alert").textContent).toBe("You do not have permission to do this.");
    expect(results()).toBeNull();
  });

  it("shows a message when the search fails outright, and clears it on the next search that works", async () => {
    searchDocumentEmployeesAction.mockRejectedValueOnce(new Error("Failed to fetch"));
    show();
    type("as");
    await wait();
    expect(screen.getByRole("alert").textContent).toBe("Failed to fetch");

    type("ash");
    await wait();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(results()).getAllByRole("button")).toHaveLength(2);
  });

  it("hides the matches again when the text drops below two characters", async () => {
    show();
    type("as");
    await wait();
    expect(results()).not.toBeNull();
    type("a");
    expect(results()).toBeNull();
    await wait(1000);
    expect(searchDocumentEmployeesAction).toHaveBeenCalledTimes(1);
  });

  it("ignores an answer that arrives after a newer question", async () => {
    const first = deferred();
    const second = deferred();
    searchDocumentEmployeesAction.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    show();
    type("as");
    await wait();
    type("bi");
    await wait();
    expect(searchDocumentEmployeesAction).toHaveBeenCalledTimes(2);

    // The second question is answered first; the late answer to the first one must not replace it.
    await act(async () => second.resolve([BINU]));
    await act(async () => first.resolve([ASHA]));
    expect(within(results()).getAllByRole("button")).toHaveLength(1);
    expect(within(results()).getByRole("button", { name: /^Binu Das/ })).toBeTruthy();
    expect(within(results()).queryByRole("button", { name: /^Asha Nair/ })).toBeNull();
  });

  it("choosing a match reports the employee and clears the search", async () => {
    show();
    type("as");
    await wait();
    fireEvent.click(within(results()).getByRole("button", { name: /^Asha Nair/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(ASHA);
    expect(input().value).toBe("");
    expect(results()).toBeNull();
  });

  it("the matches are plain buttons, so choosing one never submits the form around it", async () => {
    const onSubmit = vi.fn((event) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <EmployeePicker id="ownerEmployeeId" value={null} onChange={onChange} />
      </form>,
    );
    type("as");
    await wait();
    fireEvent.click(within(results()).getByRole("button", { name: /^Binu Das/ }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith(BINU);
  });

  it("can be disabled, marked invalid and given another placeholder", () => {
    render(<EmployeePicker id="x" value={null} onChange={onChange} disabled invalid placeholder="Find a person" />);
    const field = screen.getByPlaceholderText("Find a person");
    expect(isDisabled(field)).toBe(true);
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });
});

describe("EmployeePicker — with a chosen employee", () => {
  it("shows the name, number and department instead of the search field", () => {
    show({ value: ASHA });
    expect(screen.getByText("Asha Nair")).toBeTruthy();
    expect(screen.getByText("EMP0007 · Human Resources")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Search by name or number")).toBeNull();
  });

  it("leaves the department out when there is none, and says when the person has left", () => {
    const { unmount } = show({ value: BINU });
    expect(screen.getByText("EMP0008")).toBeTruthy();
    unmount();
    show({ value: { ...ASHA, active: false } });
    expect(screen.getByText("EMP0007 · Human Resources · has left")).toBeTruthy();
  });

  it("an active flag of true (or none at all) does not say 'has left'", () => {
    const { unmount } = show({ value: { ...ASHA, active: true } });
    expect(screen.queryByText(/has left/)).toBeNull();
    unmount();
    show({ value: ASHA });
    expect(screen.queryByText(/has left/)).toBeNull();
  });

  it("Clear reports null, so the form can empty the field", () => {
    show({ value: ASHA });
    fireEvent.click(screen.getByRole("button", { name: "Clear Asha Nair" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("offers no Clear button when disabled", () => {
    show({ value: ASHA, disabled: true });
    expect(screen.getByText("Asha Nair")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear Asha Nair" })).toBeNull();
  });

  it("once cleared by the form, the search field is back and empty", () => {
    const { rerender } = show({ value: ASHA });
    rerender(<EmployeePicker id="ownerEmployeeId" value={null} onChange={onChange} />);
    expect(input().value).toBe("");
    expect(results()).toBeNull();
  });
});
