import EditClinicMasterPage, { generateMetadata as masterMetadata } from "@/features/clinic-master/pages/edit-clinic-master-page";

// Item categories sit in Inventory settings; the shared master page is told which list this is.
export const generateMetadata = async ({ params }) => masterMetadata({ params: Promise.resolve({ kind: "item-categories", id: (await params).id }) });

export default async function Page({ params }) {
  const { id } = await params;
  return <EditClinicMasterPage params={Promise.resolve({ kind: "item-categories", id })} />;
}
