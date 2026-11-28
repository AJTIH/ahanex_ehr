"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";

// One tile on the module picker: a small icon card with the module name underneath (outside the card). Tiles rise in one after another when the page opens, lift on
// hover and press in on click. `children` (icon + label) is rendered by the server page, so the
// icon component never has to cross the Server -> Client boundary. Reduced-motion users get the
// tile with no movement.
export function ModuleTile({ href, index, label, children }) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 24, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 260, damping: 22, delay: reduceMotion ? 0 : 0.1 + index * 0.08 }}
      whileHover={reduceMotion ? undefined : { y: -6, scale: 1.05, transition: { type: "spring", stiffness: 400, damping: 18 } }}
      whileTap={reduceMotion ? undefined : { scale: 0.94 }}
      className="w-20 shrink-0"
    >
      <Link
        href={href}
        className="group flex w-full flex-col items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex size-16 items-center justify-center rounded-lg border bg-card shadow-sm transition-[border-color,background-color,box-shadow] duration-150 group-hover:border-primary/50 group-hover:bg-muted/40 group-hover:shadow-md">
          {children}
        </span>
        <span className="text-center text-sm font-medium leading-tight">{label}</span>
      </Link>
    </motion.div>
  );
}
