import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, KeyRound, Layers, Plus, ShieldCheck, ShieldOff, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { useConfirm } from "../../../../kernel/ui/Confirm";
import type { SocSource, SocSourceAlg, SocSourceKind } from "../../domain/CryptoGateway";
import { SectionGlyph } from "../CryptoGlyphs";
import { useNow, useSocOrg } from "../live";
import { Badge, Cell, errorText, key, LabModule, Loading, Mono, QueryError, relative, Row, Table } from "../ui";
import type { SectionProps } from ".";

const SOURCE_KINDS: SocSourceKind[] = ["forwarder", "envoy", "opa", "keycloak", "spire", "vault", "bridge", "custom"];
const KEYID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

interface GeneratedKeyBundle {
  keyid: string;
  org: string;
  alg: SocSourceAlg;
  privatePem: string;
  configJson: string;
}

function derToPem(buffer: ArrayBuffer, label: string): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

function downloadText(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function generateEd25519Keypair(): Promise<{ publicJwk: Record<string, unknown>; privatePem: string }> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  return {
    publicJwk: { kty: pub.kty, crv: pub.crv, x: pub.x },
    privatePem: derToPem(pkcs8, "PRIVATE KEY"),
  };
}

function parsePublicJwk(raw: string, alg: SocSourceAlg): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(t("Khóa công khai JWK không đúng định dạng JSON."));
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(t("Khóa công khai JWK phải là một đối tượng JSON."));
  }
  const obj = parsed as Record<string, unknown>;
  if ("d" in obj) {
    throw new Error(t("Không được dán khóa riêng (trường d) — chỉ gửi khóa công khai."));
  }
  if (alg === "ed25519") {
    if (obj.kty !== "OKP" || obj.crv !== "Ed25519" || typeof obj.x !== "string" || obj.x.length < 32) {
      throw new Error(t("Ed25519 yêu cầu JWK công khai dạng { kty: \"OKP\", crv: \"Ed25519\", x }."));
    }
    return { kty: "OKP", crv: "Ed25519", x: obj.x };
  }
  if (obj.kty !== "EC" || obj.crv !== "P-256" || typeof obj.x !== "string" || typeof obj.y !== "string") {
    throw new Error(t("ECDSA P-256 yêu cầu JWK công khai dạng { kty: \"EC\", crv: \"P-256\", x, y }."));
  }
  return { kty: "EC", crv: "P-256", x: obj.x, y: obj.y };
}

export default function SourcesSection({ api }: SectionProps) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const { org } = useSocOrg();
  const now = useNow(15_000);

  const [showCreate, setShowCreate] = useState(false);
  const [keyMode, setKeyMode] = useState<"browser" | "paste">("browser");
  const [keyid, setKeyid] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<SocSourceKind>("forwarder");
  const [alg, setAlg] = useState<SocSourceAlg>("ed25519");
  const [dailyQuota, setDailyQuota] = useState("20000");
  const [pastedJwk, setPastedJwk] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<GeneratedKeyBundle | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [activateTarget, setActivateTarget] = useState<string | null>(null);
  const [activateReason, setActivateReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedSource, setSelectedSource] = useState<string | null>(null);

  const sources = useQuery({
    queryKey: key("soc-sources", org),
    queryFn: () => (api.socSources ? api.socSources(org) : Promise.resolve({ generated_at: "", org: { id: "", slug: org, name: org, kind: "platform", enabled: true, daily_event_quota: 20000 }, items: [] })),
    staleTime: 15_000,
  });

  const members = useQuery({
    queryKey: key("soc-members", org),
    queryFn: () => (api.socOrgMembers ? api.socOrgMembers(org) : Promise.resolve(null)),
    staleTime: 30_000,
  });

  const approvals = useQuery({
    queryKey: key("approvals"),
    queryFn: () => api.approvals("all"),
    staleTime: 15_000,
    retry: false,
  });

  const overview = useQuery({
    queryKey: key("overview"),
    queryFn: () => api.overview(),
    staleTime: 20_000,
  });

  const batches = useQuery({
    queryKey: key("soc-source-batches", org, selectedSource ?? ""),
    queryFn: () => (api.socSourceBatches && selectedSource ? api.socSourceBatches(org, selectedSource, 30) : Promise.resolve(null)),
    enabled: Boolean(selectedSource && api.socSourceBatches),
    staleTime: 10_000,
  });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: key("soc-sources", org) });
    void client.invalidateQueries({ queryKey: key("approvals") });
    if (selectedSource) void client.invalidateQueries({ queryKey: key("soc-source-batches", org, selectedSource) });
  };

  const register = useMutation({
    mutationFn: async () => {
      if (!api.registerSocSource) throw new Error(t("Trình khách chưa hỗ trợ đăng ký nguồn log."));
      const cleanKeyid = keyid.trim().toLowerCase();
      const cleanName = name.trim();
      if (!KEYID_RE.test(cleanKeyid)) {
        throw new Error(t("Mã nguồn (keyid) gồm 3–64 ký tự chữ thường, số, dấu chấm, gạch dưới hoặc gạch nối."));
      }
      if (cleanName.length < 1 || cleanName.length > 80) {
        throw new Error(t("Tên nguồn cần từ 1 đến 80 ký tự."));
      }
      const quotaNum = Number(dailyQuota);
      if (!Number.isInteger(quotaNum) || quotaNum < 100 || quotaNum > 10_000_000) {
        throw new Error(t("Hạn mức ngày phải nằm trong khoảng 100 – 10.000.000 sự kiện."));
      }

      let publicJwk: Record<string, unknown>;
      let generated: GeneratedKeyBundle | null = null;
      const effectiveAlg: SocSourceAlg = keyMode === "browser" ? "ed25519" : alg;

      if (keyMode === "browser") {
        try {
          const kp = await generateEd25519Keypair();
          publicJwk = kp.publicJwk;
          const ingestUrl = `${window.location.origin}/crypto/api/ingest/v1/events`;
          const cfg = {
            org,
            keyid: cleanKeyid,
            alg: "ed25519",
            ingest_url: ingestUrl,
            private_key_path: `./${cleanKeyid}.pkcs8.pem`,
            state_dir: "./.lab-data/soc",
            flush_interval_seconds: 120,
            max_batch_events: 200,
          };
          generated = {
            keyid: cleanKeyid,
            org,
            alg: "ed25519",
            privatePem: kp.privatePem,
            configJson: JSON.stringify(cfg, null, 2),
          };
        } catch {
          throw new Error(t("Trình duyệt không hỗ trợ tạo khóa Ed25519 qua WebCrypto — hãy chuyển sang dán khóa công khai JWK."));
        }
      } else {
        publicJwk = parsePublicJwk(pastedJwk, effectiveAlg);
      }

      const created = await api.registerSocSource({
        org,
        keyid: cleanKeyid,
        name: cleanName,
        kind,
        alg: effectiveAlg,
        public_jwk: publicJwk,
        daily_quota: quotaNum,
      });
      return { created, generated };
    },
    onSuccess: ({ created, generated }) => {
      setFormError(null);
      setShowCreate(false);
      setKeyid("");
      setName("");
      setPastedJwk("");
      if (generated) setBundle(generated);
      setNotice(t("Đã đăng ký nguồn {0} ở trạng thái chờ kích hoạt (pending). Gửi yêu cầu duyệt hai người để bật nhận log.", created.keyid));
      refresh();
    },
    onError: error => setFormError(errorText(error)),
  });

  const requestActivate = useMutation({
    mutationFn: async ({ sourceKeyid, reason }: { sourceKeyid: string; reason: string }) => {
      if (!api.requestApproval) throw new Error(t("Trình khách chưa hỗ trợ gửi yêu cầu phê duyệt."));
      return api.requestApproval("source_activate", `${org}:${sourceKeyid}`, reason);
    },
    onSuccess: (_item, vars) => {
      setActivateTarget(null);
      setActivateReason("");
      setNotice(t("Đã gửi yêu cầu kích hoạt nguồn {0}. Mở mục Kiểm duyệt để phê duyệt trước khi bật.", vars.sourceKeyid));
      refresh();
    },
  });

  const activate = useMutation({
    mutationFn: (sourceKeyid: string) => {
      if (!api.activateSocSource) throw new Error(t("Trình khách chưa hỗ trợ kích hoạt nguồn."));
      return api.activateSocSource(org, sourceKeyid);
    },
    onSuccess: res => {
      setNotice(t("Đã kích hoạt nguồn {0}. Nguồn có thể gửi lô sự kiện ký RFC 9421 ngay bây giờ.", res.keyid));
      refresh();
    },
  });

  const revoke = useMutation({
    mutationFn: ({ sourceKeyid, reason }: { sourceKeyid: string; reason: string }) => {
      if (!api.revokeSocSource) throw new Error(t("Trình khách chưa hỗ trợ thu hồi nguồn."));
      return api.revokeSocSource(org, sourceKeyid, reason);
    },
    onSuccess: res => {
      setNotice(t("Đã thu hồi nguồn {0}. Mọi lô sự kiện ký bởi khóa này sẽ bị từ chối ngay.", res.keyid));
      refresh();
    },
  });

  async function askRevoke(source: SocSource) {
    if (await confirm({
      title: t("Thu hồi nguồn log {0}?", source.keyid),
      body: t("Mọi lô log ký bằng khóa này sẽ bị từ chối ngay lập tức tại cổng thu thập. Thao tác được ghi vào chuỗi Audit và không thể hoàn tác trên cùng mã khóa."),
      action: t("Thu hồi nguồn"),
      danger: true,
      surface: "ops",
    })) {
      revoke.mutate({ sourceKeyid: source.keyid, reason: "Revoked from SOC console" });
    }
  }

  function copyValue(id: string, value: string) {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(curr => (curr === id ? null : curr)), 2000);
  }

  if (sources.isPending) return <Loading />;
  if (sources.error) return <QueryError error={sources.error} retry={() => void sources.refetch()} />;

  const orgMeta = sources.data.org;
  const items = sources.data.items ?? [];
  const myUserId = overview.data?.admin.user_id ?? null;

  const openApproval = (sourceKeyid: string) =>
    (approvals.data?.items ?? []).find(
      item =>
        item.kind === "source_activate" &&
        (item.target === `${orgMeta.id}:${sourceKeyid}` || item.target === `${orgMeta.slug}:${sourceKeyid}`) &&
        (item.status === "pending" || item.status === "approved"),
    );

  const stateTone = (state: SocSource["state"]) => (state === "active" ? "ink" : state === "revoked" ? "alert" : "quiet");
  const stateLabel = (state: SocSource["state"]) =>
    state === "active" ? t("Đang hoạt động") : state === "revoked" ? t("Đã thu hồi") : t("Chờ duyệt");

  return (
    <div className="space-y-4">
      {!orgMeta.enabled && (
        <div role="status" className="rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] px-4 py-3 text-xs text-[var(--q-ink)]">
          <span className="font-semibold">{t("Tổ chức {0} hiện đang tắt nhận log ngoài.", orgMeta.name)}</span>{" "}
          <span className="text-[var(--q-muted)]">
            {t("Cổng thu thập ký RFC 9421 sẽ từ chối mọi lô gửi tới tổ chức này cho tới khi tổ chức được bật.")}
          </span>
        </div>
      )}

      {bundle && (
        <div className="rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-panel)] p-4 space-y-3" role="region" aria-label={t("Khóa riêng tạo một lần trong trình duyệt")}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-[var(--q-ink)]">
                {t("Tải khóa riêng một lần cho nguồn {0}", bundle.keyid)}
              </p>
              <p className="mt-1 text-xs text-[var(--q-muted)]">
                {t("Khóa riêng Ed25519 được tạo cục bộ trong trình duyệt và không bao giờ gửi lên máy chủ. Hãy lưu tệp PEM và cấu hình forwarder trước khi đóng hộp này.")}
              </p>
            </div>
            <Button variant="ghost" className="min-h-11 px-3 text-xs" onClick={() => setBundle(null)}>
              {t("Đã lưu, đóng hộp này")}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              className="min-h-11 px-3 text-xs"
              onClick={() => downloadText(`${bundle.keyid}.pkcs8.pem`, bundle.privatePem, "application/x-pem-file")}
            >
              <Download size={14} aria-hidden="true" /> {t("Tải khóa riêng (.pem)")}
            </Button>
            <Button
              variant="secondary"
              className="min-h-11 px-3 text-xs"
              onClick={() => downloadText(`${bundle.keyid}.forwarder.json`, bundle.configJson, "application/json")}
            >
              <Download size={14} aria-hidden="true" /> {t("Tải cấu hình forwarder (.json)")}
            </Button>
            <Button
              variant="secondary"
              className="min-h-11 px-3 text-xs"
              onClick={() => copyValue("cfg", bundle.configJson)}
            >
              {copiedKey === "cfg" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copiedKey === "cfg" ? t("Đã sao chép JSON") : t("Sao chép cấu hình JSON")}
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-[6px] border border-[var(--q-line)] bg-[var(--q-soft)] p-3 font-mono text-xs text-[var(--q-ink)]">
            {bundle.configJson}
          </pre>
        </div>
      )}

      <LabModule
        code="SOC · SOURCES"
        title={t("Nguồn log ký RFC 9421 ({0})", orgMeta.name)}
        subtitle={t("Mỗi nguồn ngoài có cặp khóa Ed25519 hoặc ECDSA P-256 riêng, xác thực từng lô bằng HTTP Message Signatures + Content-Digest SHA-256 và cấp biên nhận JWS.")}
        icon={<SectionGlyph id="keys" size={20} />}
        badge={<Badge tone="quiet">{t("{0} nguồn · hạn mức tổ chức {1}/ngày", items.length, orgMeta.daily_event_quota.toLocaleString())}</Badge>}
        defaultOpen={true}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-[var(--q-muted)]">
            {t("Điểm cuối thu thập:")}{" "}
            <Mono>/crypto/api/ingest/v1/events</Mono>{" "}
            · {t("Khóa biên nhận:")}{" "}
            <Mono>/.well-known/soc-keys.json</Mono>
          </div>
          <Button
            variant="primary"
            className="min-h-11 px-3 text-xs"
            onClick={() => {
              setShowCreate(prev => !prev);
              setFormError(null);
            }}
          >
            <Plus size={14} aria-hidden="true" /> {showCreate ? t("Đóng biểu mẫu") : t("Đăng ký nguồn log mới")}
          </Button>
        </div>

        {showCreate && (
          <div className="mb-4 rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] p-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-[var(--q-ink)]">{t("Mã nguồn (keyid)")}</span>
                <input
                  type="text"
                  value={keyid}
                  onChange={e => setKeyid(e.target.value)}
                  placeholder="lab-envoy-1"
                  className="min-h-11 w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 font-mono text-xs text-[var(--q-ink)]"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-[var(--q-ink)]">{t("Tên hiển thị")}</span>
                <input
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder={t("Ví dụ: Bộ chuyển tiếp Envoy")}
                  className="min-h-11 w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-[var(--q-ink)]">{t("Loại nguồn")}</span>
                <select
                  value={kind}
                  onChange={e => setKind(e.target.value as SocSourceKind)}
                  className="min-h-11 w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
                >
                  {SOURCE_KINDS.map(k => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-[var(--q-ink)]">{t("Hạn mức sự kiện / ngày")}</span>
                <input
                  type="number"
                  min={100}
                  max={10000000}
                  value={dailyQuota}
                  onChange={e => setDailyQuota(e.target.value)}
                  className="min-h-11 w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 font-mono text-xs text-[var(--q-ink)]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={keyMode === "browser" ? "primary" : "secondary"}
                className="min-h-11 px-3 text-xs"
                onClick={() => {
                  setKeyMode("browser");
                  setAlg("ed25519");
                }}
              >
                <KeyRound size={14} aria-hidden="true" /> {t("Tạo cặp khóa Ed25519 ngay trên trình duyệt")}
              </Button>
              <Button
                variant={keyMode === "paste" ? "primary" : "secondary"}
                className="min-h-11 px-3 text-xs"
                onClick={() => setKeyMode("paste")}
              >
                {t("Dán khóa công khai JWK sẵn có")}
              </Button>
            </div>

            {keyMode === "paste" && (
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-[var(--q-ink)]">{t("Thuật toán")}</span>
                  <select
                    value={alg}
                    onChange={e => setAlg(e.target.value as SocSourceAlg)}
                    className="min-h-11 w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
                  >
                    <option value="ed25519">ed25519</option>
                    <option value="ecdsa-p256-sha256">ecdsa-p256-sha256</option>
                  </select>
                </label>
                <label className="space-y-1 text-xs sm:col-span-3">
                  <span className="font-semibold text-[var(--q-ink)]">{t("Khóa công khai JWK (không chứa trường d)")}</span>
                  <textarea
                    rows={3}
                    value={pastedJwk}
                    onChange={e => setPastedJwk(e.target.value)}
                    placeholder='{"kty":"OKP","crv":"Ed25519","x":"..."}'
                    className="w-full rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] p-2.5 font-mono text-xs text-[var(--q-ink)]"
                  />
                </label>
              </div>
            )}

            {formError && <p role="alert" className="text-xs font-medium text-[var(--q-danger)]">{formError}</p>}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                className="min-h-11 px-4 text-xs"
                disabled={register.isPending}
                onClick={() => register.mutate()}
              >
                {register.isPending ? t("Đang đăng ký nguồn…") : t("Đăng ký nguồn (trạng thái chờ duyệt)")}
              </Button>
              <Button variant="ghost" className="min-h-11 px-3 text-xs" onClick={() => setShowCreate(false)}>
                {t("Hủy")}
              </Button>
            </div>
          </div>
        )}

        <Table
          columns={[t("Mã nguồn (keyid)"), t("Tên & loại"), t("Trạng thái"), t("Chuỗi lô"), t("Hôm nay / Hạn mức"), t("Hoạt động cuối"), ""]}
          empty={!items.length}
          emptyText={t("Chưa có nguồn log ký ngoài nào được đăng ký cho tổ chức này.")}
        >
          {items.map(source => {
            const approval = source.state === "pending" ? openApproval(source.keyid) : undefined;
            const approvedForMe = approval?.status === "approved" && (!myUserId || approval.requested_by === myUserId);
            const isExpanded = selectedSource === source.keyid;
            return (
              <Row key={source.id}>
                <Cell>
                  <Mono>{source.keyid}</Mono>
                  <div className="mt-0.5 text-xs text-[var(--q-muted)]">{source.alg}</div>
                </Cell>
                <Cell>
                  <div className="font-medium text-[var(--q-ink)]">{source.name}</div>
                  <div className="text-xs text-[var(--q-muted)]">{source.kind}</div>
                </Cell>
                <Cell>
                  <Badge tone={stateTone(source.state)}>{stateLabel(source.state)}</Badge>
                  {source.revoke_reason && (
                    <div className="mt-1 text-xs text-[var(--q-muted)]">{source.revoke_reason}</div>
                  )}
                </Cell>
                <Cell>
                  <Mono>#{source.last_seq}</Mono>
                </Cell>
                <Cell>
                  <span className="tabular-nums text-xs text-[var(--q-ink)]">
                    {(source.today_events ?? 0).toLocaleString()} / {source.daily_quota.toLocaleString()}
                  </span>
                  {(source.today_rejected ?? 0) > 0 && (
                    <div className="text-xs text-[var(--q-danger)]">
                      {t("{0} từ chối hôm nay", (source.today_rejected ?? 0).toLocaleString())}
                    </div>
                  )}
                </Cell>
                <Cell>
                  {source.last_seen_at ? relative(source.last_seen_at, now) : "—"}
                </Cell>
                <Cell>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      className="min-h-11 px-3 text-xs"
                      onClick={() => setSelectedSource(isExpanded ? null : source.keyid)}
                    >
                      <Layers size={14} aria-hidden="true" /> {isExpanded ? t("Ẩn lô") : t("Xem lô")}
                    </Button>
                    {source.state === "pending" && (
                      approvedForMe ? (
                        <Button
                          variant="primary"
                          className="min-h-11 px-3 text-xs"
                          disabled={activate.isPending}
                          onClick={() => activate.mutate(source.keyid)}
                        >
                          <ShieldCheck size={14} aria-hidden="true" /> {t("Kích hoạt nguồn")}
                        </Button>
                      ) : approval ? (
                        <Link to="/crypto/review" className="ops-icon-button !text-xs">
                          {t("Chờ duyệt")}
                        </Link>
                      ) : (
                        <Button
                          variant="secondary"
                          className="min-h-11 px-3 text-xs"
                          onClick={() => {
                            setActivateTarget(source.keyid);
                            setActivateReason("");
                          }}
                        >
                          <ShieldCheck size={14} aria-hidden="true" /> {t("Yêu cầu kích hoạt")}
                        </Button>
                      )
                    )}
                    {source.state !== "revoked" && (
                      <Button
                        variant="danger"
                        className="min-h-11 px-3 text-xs"
                        disabled={revoke.isPending}
                        onClick={() => void askRevoke(source)}
                      >
                        <ShieldOff size={14} aria-hidden="true" /> {t("Thu hồi")}
                      </Button>
                    )}
                  </div>
                </Cell>
              </Row>
            );
          })}
        </Table>

        {activateTarget && (
          <div className="mt-3 rounded-[8px] border border-[var(--q-line-strong)] bg-[var(--q-soft)] p-3">
            <p className="text-xs font-semibold text-[var(--q-ink)]">
              {t("Yêu cầu kích hoạt nguồn log {0}", activateTarget)}
            </p>
            <p className="mt-1 text-xs text-[var(--q-muted)]">
              {t("Bật nguồn thu thập mới là thao tác nới lỏng cần duyệt hai người (hoặc tự duyệt sau 30 phút nếu chỉ có một Admin Crypto).")}
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                value={activateReason}
                onChange={e => setActivateReason(e.target.value)}
                placeholder={t("Nhập lý do kích hoạt nguồn (3–300 ký tự)…")}
                aria-label={t("Lý do kích hoạt nguồn {0}", activateTarget)}
                className="min-h-11 flex-1 rounded-[8px] border border-[var(--q-field-line)] bg-[var(--q-panel)] px-3 text-xs text-[var(--q-ink)]"
              />
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  className="min-h-11 px-3 text-xs"
                  disabled={activateReason.trim().length < 3 || activateReason.trim().length > 300 || requestActivate.isPending}
                  onClick={() => requestActivate.mutate({ sourceKeyid: activateTarget, reason: activateReason.trim() })}
                >
                  {t("Gửi yêu cầu duyệt")}
                </Button>
                <Button variant="ghost" className="min-h-11 px-3 text-xs" onClick={() => setActivateTarget(null)}>
                  {t("Hủy")}
                </Button>
              </div>
            </div>
          </div>
        )}

        {notice && <p role="status" className="mt-3 text-xs font-semibold text-[var(--q-ink)]">{notice}</p>}
        {(requestActivate.error || activate.error || revoke.error) && (
          <p role="alert" className="mt-2 text-xs text-[var(--q-danger)]">
            {errorText(requestActivate.error ?? activate.error ?? revoke.error)}
          </p>
        )}

        {selectedSource && (
          <div className="mt-4 rounded-[8px] border border-[var(--q-line)] bg-[var(--q-panel)] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--q-ink)]">
                {t("Lịch sử lô đã nhận của nguồn {0}", selectedSource)}
              </p>
              <Button variant="ghost" className="min-h-11 px-3 text-xs" onClick={() => setSelectedSource(null)}>
                {t("Đóng")}
              </Button>
            </div>
            {batches.isPending ? (
              <Loading />
            ) : batches.error ? (
              <QueryError error={batches.error} retry={() => void batches.refetch()} />
            ) : (
              <Table
                columns={[t("Thứ tự (seq)"), t("Chấp nhận / Từ chối"), t("Băm lô (SHA-256)"), t("Biên nhận JWS"), t("Thời điểm nhận")]}
                empty={!batches.data?.items.length}
                emptyText={t("Nguồn này chưa gửi lô sự kiện nào.")}
              >
                {(batches.data?.items ?? []).map(batch => (
                  <Row key={batch.id}>
                    <Cell>
                      <Mono>#{batch.seq}</Mono>
                      {batch.seq_gap && (
                        <div className="mt-1">
                          <Badge tone="alert">{t("Thiếu số thứ tự")}</Badge>
                        </div>
                      )}
                    </Cell>
                    <Cell>
                      <span className="tabular-nums text-xs text-[var(--q-ink)]">
                        {batch.accepted_count} / {batch.event_count}
                      </span>
                      {batch.rejected_count > 0 && (
                        <div className="text-xs text-[var(--q-danger)]">
                          {t("{0} bị lọc", batch.rejected_count)}
                        </div>
                      )}
                    </Cell>
                    <Cell>
                      <Mono>{batch.batch_digest.slice(0, 16)}…</Mono>
                    </Cell>
                    <Cell>
                      {batch.receipt ? (
                        <Button
                          variant="ghost"
                          className="min-h-11 px-2 text-xs"
                          onClick={() => copyValue(batch.id, batch.receipt!)}
                        >
                          {copiedKey === batch.id ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                          {copiedKey === batch.id ? t("Đã sao chép") : (batch.receipt_kid ?? "JWS")}
                        </Button>
                      ) : (
                        <span className="text-xs text-[var(--q-muted)]">—</span>
                      )}
                    </Cell>
                    <Cell>{relative(batch.received_at, now)}</Cell>
                  </Row>
                ))}
              </Table>
            )}
          </div>
        )}
      </LabModule>

      <LabModule
        code="SOC · MEMBERS"
        title={t("Thành viên tổ chức ({0})", orgMeta.name)}
        subtitle={t("Mọi truy vấn dữ liệu SOC đều kiểm tra tư cách thành viên tổ chức và phiên quản trị ngay trong cơ sở dữ liệu.")}
        icon={<Users size={20} aria-hidden="true" />}
        badge={members.data ? <Badge tone="quiet">{t("{0} thành viên", members.data.items.length)}</Badge> : undefined}
        defaultOpen={false}
      >
        {members.isPending ? (
          <Loading />
        ) : members.error ? (
          <QueryError error={members.error} retry={() => void members.refetch()} />
        ) : (
          <Table
            columns={[t("Tài khoản"), t("Vai trò SOC"), t("Cấp lúc"), t("Trạng thái")]}
            empty={!members.data?.items.length}
            emptyText={t("Chưa có thành viên nào trong tổ chức này.")}
          >
            {(members.data?.items ?? []).map(member => (
              <Row key={member.user_id}>
                <Cell>
                  <div className="font-medium text-[var(--q-ink)]">
                    {member.display_name || member.username || member.user_id.slice(0, 8)}
                  </div>
                  {member.username && <div className="text-xs text-[var(--q-muted)]">@{member.username}</div>}
                </Cell>
                <Cell><Badge tone={member.role === "owner" || member.role === "admin" ? "ink" : "quiet"}>{member.role}</Badge></Cell>
                <Cell>{relative(member.granted_at, now)}</Cell>
                <Cell>
                  <Badge tone={member.revoked_at ? "alert" : "quiet"}>
                    {member.revoked_at ? t("Đã thu hồi") : t("Đang hiệu lực")}
                  </Badge>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </LabModule>
    </div>
  );
}
