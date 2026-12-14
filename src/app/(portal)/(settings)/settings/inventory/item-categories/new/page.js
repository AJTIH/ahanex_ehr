import CreateClinicMasterPage, { generateMetadata as masterMetadata } from "@/features/clinic-master/pages/create-clinic-master-page";

// Item categories sit in Inventory settings; the shared master page is told which list this is.
const params = Promise.resolve({ kind: "item-categories" });

export const generateMetadata = () => masterMetadata({ params });

export default function Page() {
  return <CreateClinicMasterPage params={params} />;
}
