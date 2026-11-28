import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pageInfo } from "@/lib/pagination";

// Previous / Next for a server-paginated list. The page lives in the URL (?page=), next to the filters, so a page can be
// bookmarked and the back button works. `params` are the filters to keep (empty values are left out). `pageKey` names the page's query key
// (default "page"): a screen with two paged lists gives each its own key, so paging one keeps the other where it is.
function hrefFor(basePath, params, page, pageKey) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  if (page > 1) query.set(pageKey, String(page));
  const text = query.toString();
  return text ? `${basePath}?${text}` : basePath;
}

export function Pager({ basePath, params, page, pageSize, total, noun = "rows", pageKey = "page" }) {
  const info = pageInfo({ page, pageSize, total });
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p className="text-muted-foreground" aria-live="polite">
        {total === 0 ? `No ${noun}` : `Showing ${info.from}–${info.to} of ${info.total} ${noun}`}
      </p>
      <div className="flex items-center gap-1">
        {info.hasPrevious ? (
          <Button asChild variant="outline" size="sm">
            <Link href={hrefFor(basePath, params, info.page - 1, pageKey)} rel="prev">
              <ChevronLeft /> Previous
            </Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            <ChevronLeft /> Previous
          </Button>
        )}
        <span className="px-2 text-muted-foreground">
          Page {info.page} of {info.pages}
        </span>
        {info.hasNext ? (
          <Button asChild variant="outline" size="sm">
            <Link href={hrefFor(basePath, params, info.page + 1, pageKey)} rel="next">
              Next <ChevronRight />
            </Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            Next <ChevronRight />
          </Button>
        )}
      </div>
    </nav>
  );
}
