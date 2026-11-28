"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, LockKeyhole, ShieldCheck } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifySaved } from "@/lib/notify";
import { unlockDocAction } from "../actions/doc-step-up-actions";
import { DocCodeForm } from "./doc-code-form";

// Full-page lock: covers the whole screen (sidebar and top bar included) until the user enters a one-time code.
// The server refuses every Document request while locked (requireDocUnlocked), so this screen is a convenience, not
// the control.
export function DocUnlockGate({ info, minutes }) {
  const router = useRouter();

  async function unlock(code) {
    await unwrapAction(unlockDocAction({ code }));
    notifySaved({ entity: "Documents", isEdit: true });
    router.refresh();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="doc-lock-title"
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-background bg-linear-to-br from-primary/10 via-background to-background"
    >
      <div className="p-4">
        <Link
          href="/modules"
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          All modules
        </Link>
      </div>

      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
          <span className="flex size-20 items-center justify-center rounded-full bg-primary/10 text-primary ring-8 ring-primary/5">
            <LockKeyhole className="size-9" aria-hidden />
          </span>
          <div className="flex flex-col gap-2">
            <h1 id="doc-lock-title" className="font-heading text-2xl font-bold tracking-tight">
              Documents are locked
            </h1>
            <p className="text-sm text-muted-foreground">
              Enter a one-time code to open the Document module. It stays open for {minutes} minutes, then locks again.
            </p>
          </div>
          <div className="flex w-full flex-col items-center rounded-xl border bg-card p-5 text-left shadow-sm">
            <DocCodeForm {...info} purpose="DOC_UNLOCK" submitLabel="Unlock Documents" onSubmit={unlock} />
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-4" aria-hidden />
            Every unlock and every secure file view is recorded.
          </p>
        </div>
      </main>
    </div>
  );
}
