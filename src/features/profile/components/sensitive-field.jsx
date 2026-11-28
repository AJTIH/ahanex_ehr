"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";

// How long a revealed value stays on screen.
export const REVEAL_MS = 60_000;
export const REVEAL_FAILED = "Couldn't show this value. Try again.";

// One sensitive number (PAN, Aadhaar, account number...). The screen only ever knows whether a value is stored and its last four
// characters ("••••1234"); the full value is fetched on demand by `onReveal(field)` (a promise of the plain string) and kept in
// this component's state only: it is never put in an attribute, a title or a URL, it goes away after 60 seconds, when the page is
// left, and when the component is removed.
//
// What the field hands to `onChange` follows the server's rules: undefined = keep what is stored (the field was not touched),
// a string = replace, "" = clear. `canEdit` false hides Replace and Clear (Reveal stays: it needs the sensitive rights, not Edit).
export function SensitiveField({ id, label, present, last4, canEdit, revealField, onReveal, onChange, error, inputMode, maxLength = 40 }) {
  const [mode, setMode] = useState("keep"); // keep | replace | clear
  const [typed, setTyped] = useState("");
  const [revealed, setRevealed] = useState(null);
  const [revealError, setRevealError] = useState(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const hide = () => setRevealed(null);
    window.addEventListener("pagehide", hide);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", hide);
    };
  }, []);

  useEffect(() => {
    if (revealed === null) return undefined;
    const timer = setTimeout(() => setRevealed(null), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [revealed]);

  async function toggleReveal() {
    if (revealed !== null) {
      setRevealed(null);
      return;
    }
    setRevealError(null);
    setBusy(true);
    try {
      const value = await onReveal(revealField ?? id);
      if (mounted.current) setRevealed(String(value));
    } catch {
      // A short generic message: the reason (a missing right, a missing key) is not for the screen.
      if (mounted.current) setRevealError(REVEAL_FAILED);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const choose = (next) => {
    setMode(next);
    setTyped("");
    setRevealed(null);
    onChange?.(next === "clear" ? "" : undefined);
  };

  const typing = canEdit && (mode === "replace" || !present);
  const showInput = typing && mode !== "clear";

  return (
    <Field className="gap-1" data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id} className="text-xs">{label}</FieldLabel>
      {showInput ? (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            value={typed}
            autoComplete="off"
            inputMode={inputMode}
            maxLength={maxLength}
            aria-invalid={Boolean(error)}
            placeholder={present ? "Type the new value" : undefined}
            onChange={(event) => {
              setTyped(event.target.value);
              onChange?.(event.target.value.trim() === "" ? undefined : event.target.value);
            }}
          />
          {present && (
            <Button type="button" variant="ghost" size="sm" onClick={() => choose("keep")}>
              Cancel
            </Button>
          )}
        </div>
      ) : mode === "clear" ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Will be cleared when you save.</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => choose("keep")}>
            Undo
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span id={`${id}-value`} className={present ? "font-mono text-sm" : "text-sm text-muted-foreground"}>
            {!present ? "Not recorded" : revealed !== null ? revealed : `••••${last4 ?? ""}`}
          </span>
          {present && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`${revealed !== null ? "Hide" : "Reveal"} ${label}`}
              disabled={busy}
              onClick={toggleReveal}
            >
              {revealed !== null ? <EyeOff /> : <Eye />}
            </Button>
          )}
          {present && canEdit && (
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => choose("replace")}>
                Replace
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => choose("clear")}>
                Clear
              </Button>
            </>
          )}
        </div>
      )}
      {revealError && <p role="alert" className="text-xs text-destructive">{revealError}</p>}
      <FieldError className="text-xs" errors={[error]} />
    </Field>
  );
}
