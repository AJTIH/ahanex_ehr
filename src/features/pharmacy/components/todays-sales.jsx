"use client";

import { TodaysBills } from "@/features/billing/components/todays-bills";
import { pharmacyOps } from "./pharmacy-ops";

// Today's pharmacy sales: the shared list of today's documents, worded for sales. (A client component so the page, a server component, does
// not have to pass functions down.)   sales: pharmacyService.listToday()   rights: { canPay, canCancel, canRefund }
export function TodaysSales({ sales, rights }) {
  return <TodaysBills bills={sales} rights={rights} ops={pharmacyOps} />;
}
