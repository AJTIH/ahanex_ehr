"use client";

import { createContext, useContext, useState } from "react";

const LiveContext = createContext(null);
const PublishContext = createContext(null);

// Holds what the section menu and the summary beside the form show. The form publishes to it as the doctor types; before that (and in the
// read-only view) it holds the saved values. Two contexts, so the form that publishes is not re-rendered by its own numbers.
export function ConsultationLiveProvider({ initial, children }) {
  const [live, setLive] = useState(initial);
  return (
    <PublishContext.Provider value={setLive}>
      <LiveContext.Provider value={live}>{children}</LiveContext.Provider>
    </PublishContext.Provider>
  );
}

export function useConsultationLive() {
  const live = useContext(LiveContext);
  if (!live) throw new Error("useConsultationLive needs a ConsultationLiveProvider");
  return live;
}

export function usePublishConsultationLive() {
  const publish = useContext(PublishContext);
  if (!publish) throw new Error("usePublishConsultationLive needs a ConsultationLiveProvider");
  return publish;
}
