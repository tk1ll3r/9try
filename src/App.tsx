import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { UpdatePrompt } from "./app/UpdatePrompt";
import "./kernel/install";
import { t } from "./kernel/i18n"; // starts listening for the browser's install offer
import { ErrorBoundary } from "./kernel/ui/ErrorBoundary";
import { OpenFromPush } from "./app/OpenFromPush";

const AuthenticatedApp = lazy(() => import("./app/AuthenticatedApp"));

export default function App() {
  return <BrowserRouter>
    <UpdatePrompt />
    <OpenFromPush />
    <ErrorBoundary>
      <Suspense fallback={<div role="status" className="grid min-h-dvh place-items-center">{t("Đang tải…")}</div>}>
        <Routes>
          <Route path="/*" element={<AuthenticatedApp />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  </BrowserRouter>;
}
