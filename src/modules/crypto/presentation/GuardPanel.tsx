import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { t } from "../../../kernel/i18n";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import type { CryptoConsoleApi } from "../domain/CryptoGateway";
import type { BlockEntry } from "../domain/Exchange";
import { Badge, Card, Cell, errorText, InlineSkeleton, key, Mono, Row, Table } from "./ui";
import { useNow } from "./live";

const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString();

function remaining(block: BlockEntry, nowMs: number) {
  const seconds = Math.max(0, block.until - Math.floor(nowMs / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)}p ${seconds % 60}s` : `${seconds}s`;
}

/** Active Edge Guard blocks with 1-click unblock & live refresh. */
export function GuardPanel({ api, live = false }: { api: CryptoConsoleApi; live?: boolean }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const now = useNow(1000);
  const guard = useQuery({
    queryKey: key("guard"),
    queryFn: () => api.guard(),
    refetchInterval: live ? 2000 : 15000,
    refetchIntervalInBackground: false,
    staleTime: live ? 1500 : 10000,
  });
  const lift = useMutation({
    mutationFn: (blockKey: string) => api.unblock(blockKey),
    onSettled: () => void client.invalidateQueries({ queryKey: key("guard") }),
  });
  const items = guard.data?.items ?? [];

  return (
    <Card
      title={t("Nguồn đang bị chặn ở Edge Guard")}
      action={
        <div className="flex items-center gap-2">
          <Badge tone={items.length ? "alert" : "quiet"}>
            {items.length ? t("{0} đang chặn", items.length) : t("không có nguồn bị chặn")}
          </Badge>
          <Button variant="ghost" className="min-h-11 px-3" onClick={() => void guard.refetch()} aria-label={t("Tải lại danh sách chặn")}>
            <RefreshCw size={14} className={guard.isFetching ? "animate-spin" : ""} aria-hidden="true" />
          </Button>
        </div>
      }
    >
      {guard.error ? (
        <p role="alert" className="text-sm text-[var(--q-sig-ink)]">{errorText(guard.error)}</p>
      ) : guard.isPending ? (
        <InlineSkeleton lines={3} label={t("Đang đọc trạng thái Edge Guard…")} />
      ) : !items.length ? (
        <p className="flex items-center gap-2 text-sm text-[var(--q-muted)]">
          <ShieldCheck size={16} aria-hidden="true" className="text-[var(--q-ink)]" />
          {t("Chưa có nguồn nào bị chặn. Guard sẽ tự động khóa nguồn sau nhiều lần gửi token hoặc proof sai liên tiếp.")}
        </p>
      ) : (
        <Table columns={[t("Nguồn (đã băm)"), t("Lý do chặn"), t("Mức"), t("Đã từ chối"), t("Hết hạn"), ""]}>
          {items.map(block => (
            <Row key={block.key}>
              <Cell>
                <Mono>{block.key}</Mono>
                <div className="text-[var(--q-muted)]">{block.key.startsWith("sandbox:") ? t("vùng thử nghiệm") : t("mặt phẳng API")}</div>
              </Cell>
              <Cell>
                {block.reason === "auto_failed_checks" ? t("Vượt ngưỡng sai chữ ký / proof") : block.reason}
                <div className="text-[var(--q-muted)]">
                  {block.by === "gateway" ? t("tự động bởi Gateway") : t("bởi quản trị viên")} · {clock(block.created)}
                </div>
              </Cell>
              <Cell>{block.level}</Cell>
              <Cell>{t("{0} yêu cầu", block.refused)}</Cell>
              <Cell>
                {clock(block.until)}
                <div className="text-[var(--q-muted)]">{t("còn {0}", remaining(block, now))}</div>
              </Cell>
              <Cell>
                <Button
                  variant="secondary"
                  className="min-h-11 px-3"
                  disabled={lift.isPending}
                  onClick={async () => {
                    if (await confirm({
                      title: t("Gỡ chặn nguồn này?"),
                      body: t("Nguồn này sẽ gửi yêu cầu trở lại được ngay lập tức. Thao tác gỡ chặn được ghi vào chuỗi nhật ký bảo mật."),
                      action: t("Gỡ chặn ngay"),
                      danger: false,
                      surface: "ops",
                    })) lift.mutate(block.key);
                  }}
                >
                  {t("Gỡ chặn")}
                </Button>
              </Cell>
            </Row>
          ))}
        </Table>
      )}
      {lift.error && <p role="alert" className="mt-2 text-xs text-[var(--q-sig-ink)]">{errorText(lift.error)}</p>}
    </Card>
  );
}
