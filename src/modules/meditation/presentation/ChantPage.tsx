import { Navigate } from "react-router-dom";

/**
 * Chanting & Buddha Recitation have been merged into the unified Thiền hub (/meditate);
 * keep /meditate/chant redirecting smoothly with chanting pre-selected so saved links never break.
 */
export function ChantPage() {
  return <Navigate to="/meditate" state={{ practice: "chant" }} replace />;
}
