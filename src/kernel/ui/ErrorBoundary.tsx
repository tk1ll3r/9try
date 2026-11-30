import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "../errorReport";
import { t } from "../i18n";
import { Button } from "./Button";

const reloadGuardKey = "gnouht-error-boundary-reloaded";

function isChunkError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return /dynamically imported module|ChunkLoadError|Importing a module script failed|Loading chunk/i.test(message);
}

interface Props {
  children: ReactNode;
  /** Resets the boundary automatically when this key changes (e.g. pathname). */
  resetKey?: string;
  /** Compact mode fits inside AppShell without taking full viewport height. */
  compact?: boolean;
}

interface State {
  error: Error | null;
}

/**
 * Catches runtime or lazy-chunk failures so a single broken module or flaky mobile connection
 * never blanks the whole app. Chunk errors reload once automatically; persistent failures show
 * a clean Vibrant Block recovery card.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    if (typeof window !== "undefined" && !isChunkError(error)) reportError("boundary", error);
    if (typeof window === "undefined" || !isChunkError(error)) return;
    try {
      if (sessionStorage.getItem(reloadGuardKey)) return;
      sessionStorage.setItem(reloadGuardKey, "1");
      window.location.reload();
    } catch { /* storage blocked — fall back to manual reload card */ }
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private retry = () => {
    try { sessionStorage.removeItem(reloadGuardKey); } catch { /* ignore */ }
    if (this.state.error && isChunkError(this.state.error)) {
      window.location.reload();
      return;
    }
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;
    const chunk = isChunkError(this.state.error);
    return (
      <div
        role="alert"
        className={`grid place-items-center p-6 ${this.props.compact ? "min-h-[45vh]" : "min-h-dvh bg-[var(--paper)] text-[var(--ink)]"}`}
      >
        <div className="w-full max-w-md rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center shadow-[var(--e2)]">
          <h1 className="font-display text-2xl font-extrabold tracking-tight">
            {chunk ? t("Không tải được màn hình này") : t("Đã có lỗi xảy ra")}
          </h1>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
            {chunk
              ? t("Kết nối vừa bị gián đoạn hoặc ứng dụng vừa có bản mới. Tải lại để tiếp tục.")
              : t("Màn hình này gặp trục trặc tạm thời. Bạn thử tải lại nhé.")}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button onClick={this.retry}>{t("Thử tải lại")}</Button>
            {!this.props.compact && (
              <Button variant="ghost" onClick={() => { window.location.assign("/"); }}>
                {t("Về trang chủ")}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
