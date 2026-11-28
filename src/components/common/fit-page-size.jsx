"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const MIN_ROWS = 5;
const MAX_ROWS = 100;
const FALLBACK_ROW_HEIGHT = 41; // px, a default table row, used while the table has no rows to measure
const BOTTOM_RESERVE = 72; // px kept below the table for the pager and the page padding

// How many table rows fit between the top of the table and the bottom of the window.
export function rowsThatFit({ viewportHeight, tableTop, headHeight, rowHeight }) {
  const free = viewportHeight - tableTop - headHeight - BOTTOM_RESERVE;
  return Math.min(Math.max(Math.floor(free / (rowHeight || FALLBACK_ROW_HEIGHT)), MIN_ROWS), MAX_ROWS);
}

// Renders nothing. Puts ?size= in the URL so the SERVER pages the list with as many rows as fit the window height; the page
// then needs no inner scrolling. `tableId` is the id of the element that wraps the <table>. It re-measures when the window is
// resized (debounced). `current` is the page size the server used.
export function FitPageSize({ tableId, current }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const asked = useRef(current); // the last size this component put in the URL: never ask for the same one twice

  useEffect(() => {
    asked.current = current;
  }, [current]);

  useEffect(() => {
    let timer;
    function measure() {
      const wrapper = document.getElementById(tableId);
      if (!wrapper) return;
      const head = wrapper.querySelector("thead");
      const row = wrapper.querySelector("tbody tr");
      const rowHeight = row && wrapper.querySelectorAll("tbody tr").length > 1 ? row.getBoundingClientRect().height : 0;
      const size = rowsThatFit({
        viewportHeight: window.innerHeight,
        tableTop: wrapper.getBoundingClientRect().top + window.scrollY,
        headHeight: head ? head.getBoundingClientRect().height : 0,
        rowHeight,
      });
      if (size === asked.current) return;
      asked.current = size;
      const query = new URLSearchParams(searchParams.toString());
      query.set("size", String(size));
      query.delete("page"); // the rows per page changed, so the old page number no longer points at the same rows
      router.replace(`${pathname}?${query.toString()}`, { scroll: false });
    }
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(measure, 300);
    };
    measure();
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [tableId, pathname, router, searchParams]);

  return null;
}
