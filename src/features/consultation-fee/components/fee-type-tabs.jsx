import Link from "next/link";
import { Button } from "@/components/ui/button";
import { FEE_TYPES, feesPath } from "../constants/fee-constants";

const TABS = [{ value: null, label: "All" }, ...Object.values(FEE_TYPES).map((t) => ({ value: t.value, label: t.short }))];

// The fee type as links: the choice lives in the URL (?type=), so the SERVER runs the query and the page can be bookmarked.
export function FeeTypeTabs({ feeType }) {
  return (
    <nav aria-label="Fee type" className="flex flex-wrap items-center gap-1">
      {TABS.map((tab) => (
        <Button key={tab.label} asChild variant={feeType === tab.value ? "secondary" : "ghost"} size="sm" aria-current={feeType === tab.value ? "page" : undefined}>
          <Link href={tab.value ? `${feesPath}?type=${tab.value}` : feesPath}>{tab.label}</Link>
        </Button>
      ))}
    </nav>
  );
}
