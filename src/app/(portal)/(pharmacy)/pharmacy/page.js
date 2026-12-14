import { redirect } from "next/navigation";
import { paths } from "@/features/pharmacy/constants/pharmacy-constants";

// The module home is the sales page (its own page check still applies there).
export default function PharmacyHomePage() {
  redirect(paths.sales);
}
