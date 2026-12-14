"use client";

import { createContext, useContext, useState } from "react";

const LiveContext = createContext(null);
const PublishContext = createContext(null);

// Holds what the section menu, the header chips and the live card show. The form publishes to it as the nurse types; before that it holds the
// saved values. Two contexts, so the form that publishes is not re-rendered by its own numbers.
export function AssessmentLiveProvider({ initial, children }) {
  const [live, setLive] = useState(initial);
  return (
    <PublishContext.Provider value={setLive}>
      <LiveContext.Provider value={live}>{children}</LiveContext.Provider>
    </PublishContext.Provider>
  );
}

export function useAssessmentLive() {
  const live = useContext(LiveContext);
  if (!live) throw new Error("useAssessmentLive needs an AssessmentLiveProvider");
  return live;
}

export function usePublishAssessmentLive() {
  const publish = useContext(PublishContext);
  if (!publish) throw new Error("usePublishAssessmentLive needs an AssessmentLiveProvider");
  return publish;
}
