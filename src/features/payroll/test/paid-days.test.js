import { describe, expect, it } from "vitest";
import { dayPay, paidDaysOf } from "../rules/paid-days";

const day = (statusCode, extra = {}) => ({ date: "2026-11-02", statusCode, status: "PRESENT", leave: null, ...extra });
const leave = (code, tenths = 10, status = tenths === 10 ? "ON_LEAVE" : "HALF_LEAVE") => ({ date: "2026-11-02", statusCode: code, status, leave: { code, tenths, name: code } });
const many = (code, n) => Array.from({ length: n }, () => day(code));

describe("dayPay", () => {
  it("pays a worked day, a late day, a regularised day and a one-hour-permission day in full", () => {
    for (const code of ["P", "LC", "MPP", "OHP", "ODP"]) expect(dayPay(day(code))).toEqual({ paid: 2, lop: 0, unsettled: false });
  });

  it("pays weekly / night / compensatory / duty offs, holidays and holiday work in full", () => {
    for (const code of ["WOFF", "NOFF", "COFF", "DOFF", "H", "HP"]) expect(dayPay(day(code))).toEqual({ paid: 2, lop: 0, unsettled: false });
  });

  it("absent and unauthorised absence are loss of pay", () => {
    expect(dayPay(day("A"))).toEqual({ paid: 0, lop: 2, unsettled: false });
    expect(dayPay(day("UA"))).toEqual({ paid: 0, lop: 2, unsettled: false });
  });

  it("a half day loss of pay (HD, CHD, EGHD) pays half", () => {
    for (const code of ["HD", "CHD", "EGHD"]) expect(dayPay(day(code))).toEqual({ paid: 1, lop: 1, unsettled: false });
  });

  it("paid leave is paid; LWP and ESI are always unpaid; a type the master marks unpaid is unpaid", () => {
    expect(dayPay(leave("CL"))).toEqual({ paid: 2, lop: 0, unsettled: false });
    expect(dayPay(leave("LWP"))).toEqual({ paid: 0, lop: 2, unsettled: false });
    expect(dayPay(leave("ESI"))).toEqual({ paid: 0, lop: 2, unsettled: false });
    expect(dayPay(leave("XL"), ["XL"])).toEqual({ paid: 0, lop: 2, unsettled: false });
  });

  it("half a day of paid leave: the punched other half is paid, the unpunched one is loss of pay", () => {
    expect(dayPay(leave("HCL", 5, "HALF_LEAVE"))).toEqual({ paid: 2, lop: 0, unsettled: false });
    expect(dayPay(leave("HDCL", 5, "HALF_LEAVE_NO_PUNCH"))).toEqual({ paid: 1, lop: 1, unsettled: false });
  });

  it("half a day of unpaid leave (the LWP half-day code HD from the master) with the other half worked pays half", () => {
    expect(dayPay(leave("HD", 5, "HALF_LEAVE"), ["LWP", "HD"])).toEqual({ paid: 1, lop: 1, unsettled: false });
  });

  it("not rostered, a flagged missed punch, in progress, upcoming and a blank code are unsettled and not paid", () => {
    for (const code of ["NR", "MP", "IP", "-", ""]) expect(dayPay(day(code))).toEqual({ paid: 0, lop: 2, unsettled: true });
  });
});

describe("paidDaysOf", () => {
  it("28 present days and 2 unauthorised absences -> 28 paid, 2 loss of pay", () => {
    expect(paidDaysOf([...many("P", 22), ...many("WOFF", 6), ...many("UA", 2)])).toEqual({ countedDays: 30, paidDays: 28, lopDays: 2, unsettledDays: 0 });
  });

  it("counts half days as 0.5 and keeps paid + loss of pay = counted", () => {
    const result = paidDaysOf([day("P"), day("EGHD"), leave("HDCL", 5, "HALF_LEAVE_NO_PUNCH"), day("NR")]);
    expect(result).toEqual({ countedDays: 4, paidDays: 2, lopDays: 2, unsettledDays: 1 });
    expect(result.paidDays + result.lopDays).toBe(result.countedDays);
  });

  it("no rows -> nothing counted", () => {
    expect(paidDaysOf([])).toEqual({ countedDays: 0, paidDays: 0, lopDays: 0, unsettledDays: 0 });
  });
});
