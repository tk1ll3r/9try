import { CheckCircle2, X, XCircle } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { t } from "../../../../kernel/i18n";

interface Toast { id: number; text: string; failed: boolean }
const ToastContext = createContext<(text: string, failed?: boolean) => void>(() => undefined);

/** What an admin action did, said once at the foot of the screen and read out; it goes after a few seconds. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const close = useCallback((id: number) => setToasts(list => list.filter(toast => toast.id !== id)), []);
  const show = useCallback((text: string, failed = false) => {
    const id = next.current++;
    setToasts(list => [...list.slice(-2), { id, text, failed }]);
    window.setTimeout(() => close(id), failed ? 9000 : 5000);
  }, [close]);
  return <ToastContext.Provider value={show}>
    {children}
    <div data-surface="admin" className="admin-toasts" role="status" aria-live="polite">
      {toasts.map(toast => <div key={toast.id} className="admin-toast" data-failed={toast.failed || undefined}>
        {toast.failed ? <XCircle size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
        <span className="min-w-0 flex-1">{toast.text}</span>
        <button type="button" aria-label={t("Đóng")} className="admin-icon-button" onClick={() => close(toast.id)}><X size={16} aria-hidden="true" /></button>
      </div>)}
    </div>
  </ToastContext.Provider>;
}

export const useToast = () => useContext(ToastContext);
