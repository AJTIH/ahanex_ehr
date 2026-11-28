"use client";

import { useState, useTransition } from "react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";

// The text the service throws for a stale section token (errors.conflict in profileService).
export const SECTION_CONFLICT_MESSAGE = "This section was changed by someone else. Reload and try again.";

// The save cycle every profile section shares: the section's token lives here (replaced by the token a save returns),
// a stale save becomes `conflict` (shown with a Reload button), any other refusal becomes `error`.
// `version` goes up when the page brings a token this section did not produce itself (after Reload): the section then resets its form.
// `isDirty` is the form's: outside news (a new server token, e.g. after ANOTHER section saved or after a Reload) never wipes unsaved edits.
// A dirty form keeps what was typed and shows the conflict notice instead; its Reload button (`reload`) then takes the newer data.
export function useSectionSave({ save, updatedAt, isDirty = false }) {
  const propToken = updatedAt ?? null;
  const [token, setToken] = useState(propToken);
  const [seenProp, setSeenProp] = useState(propToken);
  const [version, setVersion] = useState(0);
  const [pending, startTransition] = useTransition();
  const [savedAt, setSavedAt] = useState(null);
  const [error, setError] = useState(null);
  const [conflict, setConflict] = useState(false);
  const [outdated, setOutdated] = useState(false); // newer server data is waiting behind a dirty form

  const adoptServerToken = () => {
    setToken(propToken);
    setSeenProp(propToken);
    setConflict(false);
    setError(null);
    setOutdated(false);
    setVersion((value) => value + 1);
  };

  // Adjusting state while rendering (not in an effect): a new prop token that is not the one our own save just returned is outside news.
  // A clean form (or one already showing a stale-section notice from a refused save) takes it; a dirty one keeps its edits and says so.
  if (propToken !== seenProp) {
    if (propToken === token) setSeenProp(propToken);
    else if (isDirty && (!conflict || outdated)) {
      setSeenProp(propToken);
      setOutdated(true);
      setConflict(true);
    } else adoptServerToken();
  }

  // The Reload button of the notice: when newer data waits behind the dirty form, take it now (the section resets from its props).
  const reload = () => {
    if (outdated) adoptServerToken();
  };

  function submit(data, { onSaved } = {}) {
    setError(null);
    setConflict(false);
    startTransition(async () => {
      try {
        const result = await unwrapAction(save({ ...data, expectedUpdatedAt: token }));
        setToken(result?.updatedAt ?? null);
        setSavedAt(Date.now());
        onSaved?.();
      } catch (failure) {
        const message = failure?.message ?? "Something went wrong. Try again.";
        if (message === SECTION_CONFLICT_MESSAGE) setConflict(true);
        else {
          setError(message);
          notifyError("Couldn't save", message);
        }
      }
    });
  }

  return { token, pending, savedAt, error, conflict, version, submit, reload };
}
