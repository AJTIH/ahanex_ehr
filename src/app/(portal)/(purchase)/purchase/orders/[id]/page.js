import PoEditPage from "@/features/purchase/pages/po-edit-page";
import PoViewPage, { metadata } from "@/features/purchase/pages/po-view-page";

export { metadata };

// The order's page; "?edit=1" opens a draft in the order desk instead.
export default async function Page(props) {
  const query = (await props.searchParams) ?? {};
  return query.edit ? <PoEditPage params={props.params} /> : <PoViewPage params={props.params} />;
}
