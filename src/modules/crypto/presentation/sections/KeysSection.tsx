import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, RotateCw, ShieldOff } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { useConfirm } from "../../../../kernel/ui/Confirm";
import { markDemo } from "../../application/demoProgress";
import { rotationRun } from "../../application/rotation";
import { KeyLifecycleSchematic, SectionGlyph } from "../CryptoGlyphs";
import { useNow } from "../live";
import { RunActions, Segmented } from "../parts";
import { Badge, Cell, errorText, key, LabModule, Loading, Mono, QueryError, relative, Row, Table, Tabs } from "../ui";
import AccessSection from "./AccessSection";
import SourcesSection from "./SourcesSection";
import type { SectionProps } from ".";

type PageTab = "keys" | "sessions" | "sources";

export default function KeysSection({ api }: SectionProps) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const now = useNow(5000);
  const [alg, setAlg] = useState("EdDSA");
  const [auditAlg, setAuditAlg] = useState("ES256");
  const [retireRequestKid, setRetireRequestKid] = useState<string | null>(null);
  const [retireReason, setRetireReason] = useState("");
  const [requestNotice, setRequestNotice] = useState<string | null>(null);

  const rawTab = params.get("tab");
  const pageTab: PageTab = rawTab === "sessions" || rawTab === "sources" ? rawTab : "keys";
  const setPageTab = (nextTab: PageTab) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      if (nextTab === "keys") next.delete("tab"); else next.set("tab", nextTab);
      return next;
    }, { replace: true });
  };

  const keys = useQuery({ queryKey: key("keys"), queryFn: () => api.keys(), refetchInterval: 20000, refetchIntervalInBackground: false, staleTime: 15000 });
  const auditKeys = useQuery({ queryKey: key("audit-keys"), queryFn: () => api.auditKeys() });
  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview(), staleTime: 20000 });
  const approvals = useQuery({
    queryKey: key("approvals"),
    queryFn: () => api.approvals("all"),
    staleTime: 15000,
    retry: false,
  });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: key("keys") });
    void client.invalidateQueries({ queryKey: key("approvals") });
    void client.invalidateQueries({ queryKey: key("overview") });
    void client.invalidateQueries({ queryKey: key("audit") });
  };
  const rotate = useMutation({ mutationFn: () => rotationRun(api, alg, { retirePrevious: false }), onSuccess: () => markDemo("rotate"), onSettled: refresh });
  const retire = useMutation({ mutationFn: (kid: string) => api.retireKey(kid), onSuccess: () => markDemo("rotate"), onSettled: refresh });
  const requestRetire = useMutation({
    mutationFn: ({ kid, reason }: { kid: string; reason: string }) => api.requestKeyRetire(kid, reason),
    onSuccess: (_item, vars) => {
      setRetireRequestKid(null);
      setRetireReason("");
      setRequestNotice(t("Đã gửi yêu cầu thu hồi sớm khóa {0}. Mở Kiểm duyệt để phê duyệt trước khi thực hiện.", vars.kid));
      refresh();
    },
  });
  const rotateAudit = useMutation({ mutationFn: () => api.rotateAuditKey(auditAlg), onSettled: () => void client.invalidateQueries({ queryKey: key("audit-keys") }) });

  const myUserId = overview.data?.admin.user_id ?? null;
  const openKeyApproval = (kid: string) =>
    (approvals.data?.items ?? []).find(item => item.kind === "key_retire" && item.target === kid && (item.status === "pending" || item.status === "approved"));

  const statusNote = {
    active: t("đang ký token mới"),
    verify: t("chỉ xác minh token cũ cho tới hết cửa sổ chuyển tiếp"),
    retired: t("đã thu hồi, từ chối mọi token"),
  } as const;
  const statusTone = { active: "ink", verify: "alert", retired: "quiet" } as const;
  const originText = (origin: string) => (origin === "env" ? t("Worker secret") : origin === "rotated" ? t("Xoay trong Key Store") : t("Khóa tạm (chưa cấu hình)"));

  async function askRetire(kid: string) {
    if (await confirm({
      title: t("Thu hồi khẩn cấp khóa {0}?", kid),
      body: t("Mọi token ký bởi khóa này sẽ bị từ chối ngay từ yêu cầu kế tiếp thay vì chờ hết cửa sổ chuyển tiếp. Dùng khi nghi ngờ khóa bị rò rỉ."),
      action: t("Thu hồi ngay"),
      danger: true,
      surface: "ops",
    })) retire.mutate(kid);
  }

  return (
    <div className="space-y-4">
      <Tabs
        label={t("Quản trị khóa và phiên mật mã")}
        value={pageTab}
        onChange={setPageTab}
        tabs={[
          { id: "keys", label: t("Khóa ký JWKS & Xoay khóa") },
          { id: "sessions", label: t("Phiên DPoP & Xác thực DB HMAC") },
          { id: "sources", label: t("Nguồn & tổ chức") },
        ]}
      >
      {pageTab === "sessions" ? (
        <AccessSection api={api} />
      ) : pageTab === "sources" ? (
        <SourcesSection api={api} />
      ) : keys.isPending ? (
        <Loading />
      ) : keys.error ? (
        <QueryError error={keys.error} retry={() => void keys.refetch()} />
      ) : (() => {
        const state = keys.data;
        const configured = !state.items.some(item => item.origin === "ephemeral" && item.status === "active");

        return (
          <div className="space-y-4">
            <KeyLifecycleSchematic
              activeKid={state.active_kid}
              activeAlg={state.items.find(k => k.kid === state.active_kid)?.alg}
              overlapCount={state.items.filter(k => k.status === "verify").length}
              overlapSeconds={state.overlap_seconds}
            />

            <LabModule
              code="JWKS · TOKENS"
              title={t("Danh mục khóa ký Token (JWKS)")}
              subtitle={t("Gắn cứng mã khóa kid → thuật toán theo RFC 8725, công bố khóa công khai tại /crypto/api/.well-known/jwks.json.")}
              icon={<SectionGlyph id="keys" size={20} />}
              badge={<Badge tone="quiet">{t("{0} khóa đang hiệu lực", state.items.filter(item => item.status !== "retired").length)}</Badge>}
              defaultOpen={true}
            >
              <Table columns={[t("Mã khóa (kid)"), t("Thuật toán"), t("Trạng thái"), t("Nguồn khóa"), t("Hết chuyển tiếp"), ""]} empty={!state.items.length}>
                {state.items.map(item => {
                  const inOverlap = item.status === "verify" && Boolean(item.verify_until && item.verify_until * 1000 > now);
                  const approval = inOverlap ? openKeyApproval(item.kid) : undefined;
                  const approvedForMe = approval?.status === "approved" && (!myUserId || approval.requested_by === myUserId);

                  return (
                    <Row key={item.kid}>
                      <Cell><Mono>{item.kid}</Mono></Cell>
                      <Cell>{item.alg}</Cell>
                      <Cell><Badge tone={statusTone[item.status]}>{item.status}</Badge><div className="mt-1 text-[var(--q-muted)]">{statusNote[item.status]}</div></Cell>
                      <Cell>{originText(item.origin)}</Cell>
                      <Cell>{item.verify_until ? <span title={new Date(item.verify_until * 1000).toLocaleString()}>{relative(item.verify_until * 1000, now)}</span> : "—"}</Cell>
                      <Cell>
                        {item.status === "verify" && (
                          !inOverlap ? (
                            <Button variant="danger" className="min-h-11 px-3 text-xs" disabled={retire.isPending} onClick={() => void askRetire(item.kid)}>
                              <ShieldOff size={14} aria-hidden="true" /> {t("Thu hồi ngay")}
                            </Button>
                          ) : approvedForMe ? (
                            <Button variant="danger" className="min-h-11 px-3 text-xs" disabled={retire.isPending} onClick={() => void askRetire(item.kid)}>
                              <ShieldOff size={14} aria-hidden="true" /> {t("Thực hiện thu hồi")}
                            </Button>
                          ) : approval ? (
                            <Link to="/crypto/review" className="ops-icon-button !text-xs">
                              {t("Chờ duyệt")}
                            </Link>
                          ) : (
                            <Button
                              variant="secondary"
                              className="min-h-11 px-3 text-xs"
                              disabled={requestRetire.isPending}
                              onClick={() => {
                                setRetireRequestKid(item.kid);
                                setRetireReason("");
                              }}
                            >
                              <ShieldOff size={14} aria-hidden="true" /> {t("Yêu cầu thu hồi")}
                            </Button>
                          )
                        )}
                      </Cell>
                    </Row>
                  );
                })}
              </Table>
              {retireRequestKid && (
                <div className="mt-3 rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] p-3">
                  <p className="text-xs font-semibold text-[var(--q-ink)]">
                    {t("Yêu cầu thu hồi sớm khóa {0}", retireRequestKid)}
                  </p>
                  <p className="mt-1 text-xs text-[var(--q-muted)]">
                    {t("Khóa đang trong cửa sổ xác minh nên cần duyệt hai người (hoặc tự duyệt sau 30 phút nếu chỉ còn một Admin Crypto).")}
                  </p>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      value={retireReason}
                      onChange={event => setRetireReason(event.target.value)}
                      placeholder={t("Nhập lý do thu hồi sớm (3–300 ký tự)…")}
                      aria-label={t("Lý do thu hồi sớm khóa {0}", retireRequestKid)}
                      className="min-h-11 flex-1 rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
                    />
                    <div className="flex gap-2">
                      <Button
                        variant="primary"
                        className="min-h-11 px-3 text-xs"
                        disabled={retireReason.trim().length < 3 || retireReason.trim().length > 300 || requestRetire.isPending}
                        onClick={() => requestRetire.mutate({ kid: retireRequestKid, reason: retireReason.trim() })}
                      >
                        {t("Gửi yêu cầu duyệt")}
                      </Button>
                      <Button variant="ghost" className="min-h-11 px-3 text-xs" onClick={() => setRetireRequestKid(null)}>
                        {t("Hủy")}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
              {requestNotice && <p role="status" className="mt-2 text-xs font-semibold text-[var(--q-ink)]">{requestNotice}</p>}
              {(retire.error || requestRetire.error) && <p role="alert" className="mt-2 text-sm text-[var(--q-sig-ink)]">{errorText(retire.error ?? requestRetire.error)}</p>}
              {retire.data && <p role="status" className="mt-2 text-xs font-semibold text-[var(--q-ink)]">{t("Đã thu hồi {0}; mọi token của khóa này sẽ bị từ chối từ bây giờ.", retire.data.kid)}</p>}
            </LabModule>

            <LabModule
              code="JWKS · ROTATE"
              title={t("Xoay khóa không gián đoạn")}
              subtitle={t("Phát hành khóa Ed25519 (EdDSA) hoặc ES256 mới và tự động kiểm chứng cả token cũ lẫn token mới.")}
              icon={<SectionGlyph id="control" size={20} />}
              defaultOpen={true}
            >
              {!configured ? (
                <p className="text-sm text-[var(--q-sig-ink)]">{t("Cần cấu hình secret khóa ký chính (CRYPTO_ADMIN_PRIVATE_JWK và CRYPTO_ADMIN_KID) trước khi xoay khóa.")}</p>
              ) : (
                <>
                  <p className="text-sm leading-6 text-[var(--q-muted)]">
                    {t("Khóa mới ký token ngay lập tức. Khóa cũ giữ trạng thái chỉ xác minh trong {0} phút (bằng TTL token + sai số đồng hồ) rồi tự rút khỏi JWKS — 0% gián đoạn phiên hợp lệ. Nếu nghi lộ khóa cần cắt sớm, bấm \"Yêu cầu thu hồi\" ở dòng khóa phía trên.", Math.round(state.overlap_seconds / 60))}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <div className="w-full max-w-56">
                      <Segmented label={t("Thuật toán khóa mới")} value={alg} onChange={setAlg} options={state.supported_algorithms.map(value => ({ value, label: value }))} />
                    </div>
                    <Button variant="primary" disabled={rotate.isPending} onClick={async () => {
                      if (await confirm({
                        title: t("Xoay sang khóa {0} mới?", alg),
                        body: t("Token mới sẽ ký bằng khóa mới; token đang lưu hành tiếp tục dùng tới hết hạn. Thao tác được ghi vào chuỗi Audit."),
                        action: t("Xoay khóa ngay"),
                        danger: false,
                        surface: "ops",
                      })) rotate.mutate();
                    }}>
                      <RotateCw size={15} className={rotate.isPending ? "animate-spin" : ""} aria-hidden="true" />
                      {rotate.isPending ? t("Đang xoay & kiểm chứng…") : t("Xoay khóa ký")}
                    </Button>
                  </div>
                </>
              )}
              {rotate.error && <p role="alert" className="mt-3 text-sm text-[var(--q-sig-ink)]">{errorText(rotate.error)}</p>}
              {rotate.data && (
                <div className="mt-4 space-y-3">
                  <ul className="space-y-1.5 text-xs">
                    {rotate.data.checks.map(check => (
                      <li key={check.test_id} className="flex flex-wrap items-center gap-2">
                        <Badge tone={check.status === "pass" ? "quiet" : "alert"}>{check.status}</Badge>
                        <span><b>{check.expected}</b> — <span className="text-[var(--q-muted)]">{check.observed}</span></span>
                      </li>
                    ))}
                  </ul>
                  <RunActions api={api} run={rotate.data} />
                </div>
              )}
            </LabModule>

            <LabModule
              code="JWKS · AUDIT"
              title={t("Khóa ký Audit độc lập (Merkle Root)")}
              subtitle={t("Cặp khóa tách biệt hoàn toàn với khóa ký token và không bao giờ lưu khóa riêng trong DB (/.well-known/audit-keys.json).")}
              icon={<SectionGlyph id="audit" size={20} />}
              badge={<Badge tone="ink"><KeyRound size={11} className="mr-1" aria-hidden="true" />{t("ký lô Merkle")}</Badge>}
              defaultOpen={true}
            >
              {auditKeys.error ? (
                <p role="alert" className="text-sm text-[var(--q-sig-ink)]">{errorText(auditKeys.error)}</p>
              ) : (
                <Table columns={[t("Mã khóa (kid)"), t("Thuật toán"), t("Vai trò")]} empty={!auditKeys.data?.keys.length} emptyText={t("Chưa có khóa Audit — hệ thống sẽ tự tạo ở lần niêm phong lô đầu tiên.")}>
                  {(auditKeys.data?.keys ?? []).map(item => (
                    <Row key={item.kid}>
                      <Cell><Mono>{item.kid}</Mono></Cell>
                      <Cell>{item.alg}</Cell>
                      <Cell><Badge tone={item.status === "active" ? "ink" : "quiet"}>{item.status === "active" ? t("ký lô mới") : t("xác minh lô cũ")}</Badge></Cell>
                    </Row>
                  ))}
                </Table>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <div className="w-full max-w-56">
                  <Segmented label={t("Thuật toán khóa Audit mới")} value={auditAlg} onChange={setAuditAlg} options={["ES256", "EdDSA"].map(value => ({ value, label: value }))} />
                </div>
                <Button variant="secondary" disabled={rotateAudit.isPending} onClick={async () => {
                  if (await confirm({
                    title: t("Xoay khóa ký Audit?"),
                    body: t("Các lô Merkle mới sẽ ký bằng khóa mới; khóa công khai cũ vẫn giữ lại để mọi lô đã niêm phong trước đó luôn kiểm chứng được."),
                    action: t("Xoay khóa Audit"),
                    danger: false,
                    surface: "ops",
                  })) rotateAudit.mutate();
                }}>
                  <RotateCw size={15} aria-hidden="true" /> {t("Xoay khóa Audit")}
                </Button>
              </div>
              {rotateAudit.error && <p role="alert" className="mt-2 text-sm text-[var(--q-sig-ink)]">{errorText(rotateAudit.error)}</p>}
            </LabModule>
          </div>
        );
      })()}
      </Tabs>
    </div>
  );
}
