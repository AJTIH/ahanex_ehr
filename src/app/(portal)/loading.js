import { ContentLoading } from "@/components/common/content-loading";

// Fallback for any portal route with no page-specific loading.js of its own. Sits inside
// (portal)/layout.js's <main>, so the sidebar and topbar never unmount mid-navigation.
export default function Loading() {
  return <ContentLoading />;
}
