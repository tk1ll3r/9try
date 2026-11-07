import { Navigate, useParams } from "react-router-dom";
import { sharedRoom } from "../domain/Meditation";
import { RoomView } from "./RoomView";

/** A group's room. The shared room is the Thiền tab itself, so its old address leads there. */
export function RoomPage() {
  const { id = sharedRoom } = useParams();
  if (id === sharedRoom) return <Navigate to="/meditate" replace />;
  return <RoomView key={id} groupId={id} />;
}
