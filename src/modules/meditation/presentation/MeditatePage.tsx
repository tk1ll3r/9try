import { lazy, Suspense } from "react";
import { useGuideDue } from "../../../kernel/guide";
import { useUserId } from "../../../kernel/session";
import { RoomView } from "./RoomView";

// Loaded only on the first visits, when the guide is due.
const MeditationGuide = lazy(() => import("./MeditationGuide"));

/** The Thiền tab: the shared room, where a sit starts and everyone sitting or online is seen. */
export function MeditatePage() {
  const userId = useUserId();
  const guide = useGuideDue("meditation", userId);
  return <>
    {guide !== null && <Suspense key={guide} fallback={null}><MeditationGuide /></Suspense>}
    <RoomView groupId={null} />
  </>;
}
