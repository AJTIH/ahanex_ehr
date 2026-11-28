// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MyAttendanceDays } from "@/features/attendance/components/my-attendance-days";

vi.mock("@/features/attendance-request/actions/attendance-request-actions", () => ({ previewRegularizationAction: vi.fn(), submitRegularizationAction: vi.fn(), previewOneHourAction: vi.fn(), submitOneHourAction: vi.fn() }));
const row = (over = {}) => ({
  date: "2027-03-03",
  weekday: 3,
  tone: null,
  weekOffLabel: null,
  holiday: null,
  planKind: "WORK",
  planText: "D1 — Day shift 09:00–17:00",
  shiftInText: "09:00",
  shiftOutText: "17:00",
  inText: "09:12",
  outText: "17:02",
  workedText: "7h 50m",
  status: "PRESENT_LATE_GRACE",
  statusLabel: "Present, late within grace",
  statusCode: "P",
  sentence: "Present. Late 12 min, within grace (grace used 12 of 90 this month).",
  lateMinutes: 12,
  lateWithoutReason: false,
  earlyMinutes: 0,
  earlyGoing: false,
  graceUsed: 12,
  deductionDays: 0,
  punches: [{ timeText: "09:12", deviceText: "Main gate · Ground floor" }, { timeText: "17:02", deviceText: "Device not named" }],
  ...over,
});
const ROWS = [
  row(),
  row({ date: "2027-03-04", weekday: 4, inText: "09:00", outText: "—", workedText: "—", status: "MISSED_PUNCH", statusLabel: "Missed punch", statusCode: "A", sentence: "Missed punch: only one punch was recorded.", lateMinutes: 0, graceUsed: 0, punches: [{ timeText: "09:00", deviceText: "Main gate" }] }),
  row({ date: "2027-03-05", weekday: 5, inText: "09:40", outText: "17:00", workedText: "7h 20m", status: "LATE_NO_REASON", statusLabel: "Late without valid reason", statusCode: "LC", sentence: "Late without valid reason: 40 min is over the 30-minute daily limit. Half-day deduction.", lateMinutes: 40, lateWithoutReason: true, graceUsed: 0 }),
  row({ date: "2027-03-07", weekday: 0, weekOffLabel: "Sunday", planKind: "WEEKLY_OFF", planText: "WO — Week off", shiftInText: "—", shiftOutText: "—", inText: "—", outText: "—", workedText: "—", status: "WEEK_OFF", statusLabel: "Week off", statusCode: "WOFF", sentence: "Week off.", lateMinutes: 0, graceUsed: 0, punches: [] }),
  row({ date: "2027-03-08", weekday: 1, holiday: "Holi", planKind: "HOLIDAY", planText: "Holiday: Holi", shiftInText: "—", shiftOutText: "—", inText: "—", outText: "—", workedText: "—", status: "HOLIDAY", statusLabel: "Holiday", statusCode: "H", sentence: "Holiday.", lateMinutes: 0, graceUsed: 0, punches: [] }),
  row({ date: "2027-03-09", weekday: 2, planText: "N1 — Night shift 18:00–08:00", shiftInText: "18:00", shiftOutText: "08:00 (next day)", inText: "18:05", outText: "07:55 (next day)", workedText: "13h 50m", status: "EARLY_GOING", statusLabel: "Early going", statusCode: "EGHD", sentence: "Early going 5 min. Half-day deduction.", lateMinutes: 5, graceUsed: 5, earlyMinutes: 5, earlyGoing: true }),
  row({ date: "2027-03-10", weekday: 3, inText: "09:00", outText: "17:00", workedText: "8h", status: "PRESENT", statusLabel: "Present", sentence: "Present.", lateMinutes: 0, graceUsed: 0, punches: [] }),
  row({ date: "2027-03-01", weekday: 1, planKind: "NONE", planText: "Not joined", shiftInText: "—", shiftOutText: "—", inText: "—", outText: "—", workedText: "—", status: "NOT_JOINED", statusLabel: "Not joined", statusCode: "NJ", sentence: "Not joined yet.", lateMinutes: 0, graceUsed: 0, punches: [] }),
];
const table = () => within(screen.getByTestId("days-table"));
const cards = () => within(screen.getByTestId("days-cards"));
const tr = (date) => screen.getByTestId("days-table").querySelector(`tr[data-date="${date}"]`);
const renderDays = (rows = ROWS) => render(<MyAttendanceDays rows={rows} empNo="E1001" />);

describe("MyAttendanceDays - the sheet", () => {
  it("has the columns of the paper sheet: #, Date, Emp No, Shift time (In, Out), Punch data (In, Out), Hours, LIN, EGO, Status", () => {
    renderDays();
    const headers = table().getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["#", "Date", "Emp No", "Shift time", "Punch data", "Hours", "LIN", "EGO", "Status", "In", "Out", "In", "Out"]);
  });

  it("a worked day shows the date as DD-MM-YYYY, the Emp No, the shift and punch times, the hours, LIN and the code", () => {
    renderDays();
    const first = within(tr("2027-03-03"));
    expect(first.getByText("03-03-2027")).toBeTruthy();
    expect(first.getByText("E1001")).toBeTruthy();
    expect(first.getByText("09:00")).toBeTruthy();
    expect(first.getByText("17:00")).toBeTruthy();
    expect(first.getByText("09:12")).toBeTruthy();
    expect(first.getByText("17:02")).toBeTruthy();
    expect(first.getByText("7h 50m")).toBeTruthy();
    expect(first.getByLabelText("Late in 12 minutes, within what is allowed")).toBeTruthy();
    expect(first.getByText("P")).toBeTruthy(); // late within grace is still P: the amber LIN figure shows the grace used
  });

  it("the status is HR's code with its words as the accessible name, so colour is not the only signal", () => {
    renderDays();
    expect(within(tr("2027-03-04")).getByLabelText("Missed punch").textContent).toBe("A"); // an absence unless it is regularised
    expect(within(tr("2027-03-07")).getByLabelText("Week off").textContent).toBe("WOFF");
    expect(within(tr("2027-03-10")).getByLabelText("Present").textContent).toBe("P");
  });

  it("a late that counts against the person is red and says counted; one within grace is amber", () => {
    renderDays();
    const counted = within(tr("2027-03-05")).getByLabelText("Late in 40 minutes, counted");
    expect(counted.className).toContain("text-destructive");
    const within_ = within(tr("2027-03-03")).getByLabelText("Late in 12 minutes, within what is allowed");
    expect(within_.className).toContain("text-chart-3");
    expect(within(tr("2027-03-10")).getByLabelText("No Late in").textContent).toBe("0");
  });

  it("an early going that counts is red under EGO", () => {
    renderDays();
    expect(within(tr("2027-03-09")).getByLabelText("Early going 5 minutes, counted").className).toContain("text-destructive");
  });

  it("tints the rows like the sheet: green off day, amber holiday, red for a day that costs something, none for an ordinary day", () => {
    renderDays();
    expect(tr("2027-03-07").className).toContain("bg-chart-2/10");
    expect(tr("2027-03-08").className).toContain("bg-warning/10");
    for (const date of ["2027-03-04", "2027-03-05", "2027-03-09"]) expect(tr(date).className, date).toContain("bg-destructive/10");
    expect(tr("2027-03-03").className).not.toMatch(/bg-(chart|warning|destructive)/); // within grace: not a problem
    expect(tr("2027-03-10").className).not.toMatch(/bg-(chart|warning|destructive)/);
  });

  it("a day before joining is one merged cell that says Not joined, with the NJ code", () => {
    renderDays();
    expect(within(tr("2027-03-01")).getByText("Not joined", { selector: "td" }).getAttribute("colspan")).toBe("4");
    expect(within(tr("2027-03-01")).getByText("NJ")).toBeTruthy();
  });

  it("an off day with no punch is one merged cell with the plan, not four empty ones", () => {
    renderDays();
    const sunday = within(tr("2027-03-07"));
    expect(sunday.getByText("WO — Week off")).toBeTruthy();
    expect(sunday.getByText("WO — Week off").getAttribute("colspan")).toBe("4");
    expect(sunday.getByText(/Sun · Sunday/)).toBeTruthy();
    expect(within(tr("2027-03-08")).getByText("Holiday: Holi")).toBeTruthy();
  });

  it("a night shift: the shift end and the out punch both say (next day)", () => {
    renderDays();
    expect(within(tr("2027-03-09")).getByText("08:00 (next day)")).toBeTruthy();
    expect(within(tr("2027-03-09")).getByText("07:55 (next day)")).toBeTruthy();
  });

  it("writes the sentence on the row only for the days that need one", () => {
    renderDays();
    expect(within(tr("2027-03-03")).getByText(/grace used 12 of 90/)).toBeTruthy();
    expect(within(tr("2027-03-04")).getByText("Missed punch: only one punch was recorded.")).toBeTruthy();
    expect(within(tr("2027-03-10")).queryByText("Present.")).toBeNull();
    expect(within(tr("2027-03-07")).queryByText("Week off.")).toBeNull();
  });
});

describe("MyAttendanceDays - the legend", () => {
  it("lists only the codes that appear this month, each with HR's words, and says what LIN and EGO are", () => {
    renderDays();
    const legend = screen.getByRole("list", { name: "Attendance codes used this month" });
    const text = (code) => within(legend).getByText(code).closest("li").textContent;
    expect(text("P")).toContain("Present");
    expect(text("A")).toContain("Absent without permission");
    expect(text("LC")).toContain("Late coming");
    expect(text("WOFF")).toContain("Weekly off");
    expect(text("H")).toContain("Holiday");
    expect(text("EGHD")).toContain("Early going half day");
    expect(text("NJ")).toContain("Not joined");
    expect(within(legend).queryByText("CL")).toBeNull();
    expect(within(legend).getByText(/LIN = late in, minutes/)).toBeTruthy();
  });

  it("shows no legend for an empty month", () => {
    renderDays([]);
    expect(screen.queryByRole("list", { name: "Attendance codes used this month" })).toBeNull();
  });
});

describe("MyAttendanceDays - the day details", () => {
  it("the # button opens the day's details: status, sentence, plan, shift, counted in/out and every punch with its device", async () => {
    const user = userEvent.setup();
    renderDays();
    await user.click(within(tr("2027-03-03")).getByRole("button", { name: "Details of Wed, 03-03-2027" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Wed, 03-03-2027")).toBeTruthy();
    expect(within(dialog).getByText("Emp No E1001")).toBeTruthy();
    expect(within(dialog).getByText("Present, late within grace")).toBeTruthy();
    expect(within(dialog).getByText("Present. Late 12 min, within grace (grace used 12 of 90 this month).")).toBeTruthy();
    expect(within(dialog).getByText("D1 — Day shift 09:00–17:00")).toBeTruthy();
    expect(within(dialog).getByText("09:12 / 17:02")).toBeTruthy();
    expect(within(dialog).getByText(/09:12/, { selector: "li" }).textContent).toContain("Main gate · Ground floor");
    expect(within(dialog).getByText(/17:02/, { selector: "li" }).textContent).toContain("Device not named");
  });

  it("a day with no punches says so, and the dialog closes", async () => {
    const user = userEvent.setup();
    renderDays();
    await user.click(within(tr("2027-03-07")).getByRole("button", { name: /^Details of/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("No punches on this day.")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the Emp No in the details is the one passed in, never anything else", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceDays rows={ROWS} empNo="E4516" />);
    await user.click(within(tr("2027-03-03")).getByRole("button", { name: /^Details of/ }));
    expect(within(await screen.findByRole("dialog")).getByText("Emp No E4516")).toBeTruthy();
  });
});

describe("MyAttendanceDays - the card layout for a narrow screen", () => {
  it("lays the same days out as cards with the shift, the punch, hours, LIN, EGO, the code and the sentence", () => {
    renderDays();
    expect(cards().getAllByRole("listitem")).toHaveLength(ROWS.length);
    expect(screen.getByTestId("days-cards").className).toContain("md:hidden");
    expect(screen.getByTestId("days-table").className).toContain("hidden");
    expect(screen.getByTestId("days-table").className).toContain("md:block");
    const late = within(screen.getByTestId("days-cards").querySelector('li[data-date="2027-03-05"]'));
    expect(late.getByText("09:00 – 17:00")).toBeTruthy();
    expect(late.getByText("09:40 – 17:00")).toBeTruthy();
    expect(late.getByLabelText("Late in 40 minutes, counted")).toBeTruthy();
    expect(late.getByText("LC")).toBeTruthy();
    expect(late.getByText(/40 min is over the 30-minute daily limit/)).toBeTruthy();
    expect(screen.getByTestId("days-cards").querySelector('li[data-date="2027-03-05"]').className).toContain("bg-destructive/10");
  });

  it("an off day card is just the plan, and every card has the details button", () => {
    renderDays();
    const sunday = screen.getByTestId("days-cards").querySelector('li[data-date="2027-03-07"]');
    expect(within(sunday).getByText("WO — Week off")).toBeTruthy();
    expect(within(sunday).queryByText("Hours")).toBeNull();
    expect(cards().getAllByRole("button", { name: /^Details of/ })).toHaveLength(ROWS.length);
  });
});

describe("MyAttendanceDays - an empty month", () => {
  it("shows no rows", () => {
    renderDays([]);
    expect(table().getAllByRole("row")).toHaveLength(2); // the two header rows
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });
});

describe("MyAttendanceDays - leave and unauthorised absence", () => {
  const LEAVE_ROWS = [
    row({ date: "2027-03-02", weekday: 2, status: "ON_LEAVE", statusLabel: "Casual leave", statusCode: "CL", sentence: "On Casual leave.", leave: { name: "Casual leave", code: "CL", tenths: 10 }, inText: "—", outText: "—", workedText: "—", lateMinutes: 0, graceUsed: 0, punches: [] }),
    row({ date: "2027-03-03", weekday: 3, status: "HALF_LEAVE_NO_PUNCH", statusLabel: "Sick leave", statusCode: "HDSL", sentence: "Half day of Sick leave and no punch for the other half.", leave: { name: "Sick leave", code: "HDSL", tenths: 5 }, inText: "—", outText: "—", workedText: "—", lateMinutes: 0, graceUsed: 0, punches: [] }),
    row({ date: "2027-03-04", weekday: 4, status: "ON_LEAVE", statusLabel: "Conference", statusCode: "CNFL", codeLabel: "Conference", sentence: "On Conference.", leave: { name: "Conference", code: "CNFL", tenths: 10 }, inText: "—", outText: "—", workedText: "—", lateMinutes: 0, graceUsed: 0, punches: [] }),
    row({ date: "2027-03-05", weekday: 5, status: "ABSENT", statusLabel: "Unauthorised absence", statusCode: "UA", unauthorised: true, sentence: "Unauthorised absence: no punch, no leave and nothing regularised in the time allowed.", inText: "—", outText: "—", workedText: "—", lateMinutes: 0, graceUsed: 0, punches: [] }),
    row({ date: "2027-03-08", weekday: 1, status: "ABSENT", statusLabel: "Absent", statusCode: "A", waitingLeave: true, sentence: "Absent so far: a leave application for this day is waiting for approval.", inText: "—", outText: "—", workedText: "—", lateMinutes: 0, graceUsed: 0, punches: [] }),
  ];
  const renderLeave = () => render(<MyAttendanceDays rows={LEAVE_ROWS} empNo="4516" />);

  it("shows the leave code of an approved day, and UA for an unauthorised absence, with the words as the accessible name", () => {
    renderLeave();
    expect(within(tr("2027-03-02")).getByLabelText("Casual leave").textContent).toBe("CL");
    expect(within(tr("2027-03-03")).getByLabelText("Sick leave").textContent).toBe("HDSL");
    expect(within(tr("2027-03-05")).getByLabelText("Unauthorised absence").textContent).toBe("UA");
  });

  it("writes the sentence of a leave day and of an unauthorised absence on the row", () => {
    renderLeave();
    expect(within(tr("2027-03-02")).getByText("On Casual leave.")).toBeTruthy();
    expect(within(tr("2027-03-05")).getByText(/Unauthorised absence: no punch, no leave/)).toBeTruthy();
  });

  it("a day with a waiting leave application keeps A and says it is waiting for approval, on the row and on the card", () => {
    renderLeave();
    expect(within(tr("2027-03-08")).getByLabelText("Absent").textContent).toBe("A");
    expect(within(tr("2027-03-08")).getByText("Leave waiting for approval")).toBeTruthy();
    expect(cards().getAllByText("Leave waiting for approval")).toHaveLength(1);
  });

  it("the legend explains UA and the leave codes with HR's words, and a code HR's list does not know by the leave type's name", () => {
    renderLeave();
    const legend = screen.getByRole("list", { name: "Attendance codes used this month" });
    const text = (code) => within(legend).getByText(code).closest("li").textContent;
    expect(text("UA")).toContain("Unauthorised absence");
    expect(text("CL")).toContain("Casual leave");
    expect(text("HDSL")).toContain("Half day SL without punch");
    expect(text("CNFL")).toContain("Conference");
    expect(text("A")).toContain("Absent without permission");
  });

  it("the day dialog names the leave and, for a half day, says so; a waiting application is noted", async () => {
    const user = userEvent.setup();
    renderLeave();
    await user.click(within(tr("2027-03-03")).getByRole("button", { name: /Details of/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Sick leave (half day)")).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.click(within(tr("2027-03-08")).getByRole("button", { name: /Details of/ }));
    expect(await screen.findByText("A leave application for this day is waiting for approval.")).toBeTruthy();
  });
});

// The requests of a day (release AR1): the buttons and the status of a missed-punch request or a one-hour permission, on My attendance only.
describe("MyAttendanceDays - requests of a day", () => {
  // Two days: the 4th (a missed punch) and the 5th (an ordinary day); `over` goes on the one named by `date`.
  const withRequests = (over, date = "2027-03-04") =>
    [row({ date: "2027-03-04", weekday: 4, inText: "09:00", outText: "—", workedText: "—", status: "MISSED_PUNCH", statusLabel: "Missed punch", statusCode: "A" }), row({ date: "2027-03-05", weekday: 5 })].map((r) => (r.date === date ? { ...r, ...over } : r));
  const open = async (user, date) => {
    await user.click(within(tr(date)).getByRole("button", { name: /^Details of/ }));
    return screen.findByRole("dialog");
  };

  it("a missed-punch day inside its deadline offers Request regularisation with the last day to ask, and opens the form with the day filled in", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceDays rows={withRequests({ regulariseUntil: "2027-03-06" })} empNo="E1001" canRequest />);
    const dialog = await open(user, "2027-03-04");
    expect(within(dialog).getByText("Last day to ask: 06-03-2027")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Request regularisation" }));
    expect(await screen.findByLabelText(/Day of the missed punch/)).toBeTruthy();
    expect(screen.getByLabelText(/Day of the missed punch/).value).toBe("2027-03-04");
  });

  it("a day that can still get a one-hour permission offers Request one-hour permission and opens that form with the day filled in", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceDays rows={withRequests({ oneHourOpen: true }, "2027-03-05")} empNo="E1001" canRequest />);
    const dialog = await open(user, "2027-03-05");
    await user.click(within(dialog).getByRole("button", { name: "Request one-hour permission" }));
    expect((await screen.findByLabelText(/Working day/)).value).toBe("2027-03-05");
  });

  it("shows the status of a request the day already has, and no button to ask again when nothing can be asked", async () => {
    const user = userEvent.setup();
    render(
      <MyAttendanceDays
        rows={withRequests({ regularisation: { status: "PENDING" }, permission: { status: "APPROVED", permittedFrom: "16:00", permittedTo: "17:00" } })}
        empNo="E1001"
        canRequest
      />,
    );
    const dialog = await open(user, "2027-03-04");
    expect(within(dialog).getByText(/Missed-punch request: waiting for approval/i)).toBeTruthy();
    expect(within(dialog).getByText(/One-hour permission: approved, permitted hour 16:00 to 17:00/i)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Request regularisation" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Request one-hour permission" })).toBeNull();
  });

  it("someone else's sheet (no canRequest) never shows the request block or the buttons", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceDays rows={withRequests({ regulariseUntil: "2027-03-06", oneHourOpen: true, regularisation: { status: "PENDING" } })} empNo="E1001" />);
    const dialog = await open(user, "2027-03-04");
    expect(within(dialog).queryByTestId("day-requests")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /Request/ })).toBeNull();
  });

  it("a day with nothing to ask or show has no request block", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceDays rows={withRequests({})} empNo="E1001" canRequest />);
    const dialog = await open(user, "2027-03-05");
    expect(within(dialog).queryByTestId("day-requests")).toBeNull();
  });
});
