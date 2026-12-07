import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { useConfirm } from "../../../../kernel/ui/Confirm";
import { webauthnSupported } from "../../../../kernel/webauthn";
import type { AdminSession, CryptoConsoleApi } from "../../domain/CryptoGateway";
import { SectionGlyph } from "../CryptoGlyphs";
import { Badge, Cell, LabModule, Loading, Metric, Mono, QueryError, Row, Table, When, errorText, key, short, toneFor } from "../ui";

function SessionTable({ sessions, current, busy, onRevoke, empty }: { sessions: AdminSession[]; current?: string; busy: boolean; onRevoke: (id: string) => void; empty: string }) {
  return (
    <Table columns={[t("Phiên"), t("Khóa DPoP (jkt)"), t("Tạo lúc"), t("Hoạt động cuối"), t("Hết hạn"), t("Trạng thái"), ""]} empty={!sessions.length} emptyText={empty}>
      {sessions.map(session => {
        const state = session.revoked_at ? "revoked" : new Date(session.expires_at).getTime() <= Date.now() ? "expired" : "active";
        return (
          <Row key={session.id}>
            <Cell><Mono>{short(session.id, 12)}</Mono>{current === session.id && <span className="ml-2"><Badge tone="ink">{t("phiên hiện tại")}</Badge></span>}</Cell>
            <Cell><Mono>{short(session.jkt, 12)}</Mono></Cell>
            <Cell><When value={session.created_at} /></Cell>
            <Cell><When value={session.last_seen_at} /></Cell>
            <Cell><When value={session.revoked_at ?? session.expires_at} /></Cell>
            <Cell><Badge tone={toneFor(state)}>{state}</Badge></Cell>
            <Cell>{state === "active" && <Button className="min-h-11 px-2.5 py-1 text-xs" variant="ghost" disabled={busy} onClick={() => onRevoke(session.id)}>{t("Hủy phiên")}</Button>}</Cell>
          </Row>
        );
      })}
    </Table>
  );
}

export default function AccessSection({ api }: { api: CryptoConsoleApi }) {
  const access = useQuery({ queryKey: key("access"), queryFn: () => api.access() });
  const me = useQuery({ queryKey: key("me"), queryFn: () => api.me() });
  const confirm = useConfirm();
  const client = useQueryClient();
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeSession(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("access") });
      void client.invalidateQueries({ queryKey: key("overview") });
      void client.invalidateQueries({ queryKey: key("me") });
    },
  });

  const overview = useQuery({ queryKey: key("overview"), queryFn: () => api.overview() });
  const passkeys = useQuery({ queryKey: key("passkeys"), queryFn: () => api.passkeys!(), enabled: Boolean(api.passkeys) });
  const [passkeyLabel, setPasskeyLabel] = useState("");
  const registerPasskey = useMutation({
    mutationFn: (label: string) => api.registerPasskey!(label),
    onSuccess: () => {
      setPasskeyLabel("");
      void client.invalidateQueries({ queryKey: key("passkeys") });
    },
  });
  const revokePasskey = useMutation({
    mutationFn: (id: string) => api.revokePasskey!(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("passkeys") });
    },
  });
  const others = useMutation({
    mutationFn: () => api.revokeOtherSessions(),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key("access") });
      void client.invalidateQueries({ queryKey: key("overview") });
    },
  });

  if (access.isPending) return <Loading />;
  if (access.error) return <QueryError error={access.error} retry={() => void access.refetch()} />;
  if (!access.data) return <Loading />;
  const data = access.data;

  async function askRevoke(id: string) {
    const yes = await confirm({
      title: t("Hủy phiên quản trị DPoP này?"),
      body: t("Token của phiên này sẽ bị từ chối ở ngay lần gọi DB kế tiếp. Nếu hủy phiên hiện tại, trình duyệt sẽ cấp lại phiên mới."),
      action: t("Hủy phiên"),
      danger: true,
      surface: "ops",
    });
    if (yes) revoke.mutate(id);
  }

  async function askOthers() {
    const yes = await confirm({
      title: t("Hủy toàn bộ phiên quản trị khác?"),
      body: t("Mọi phiên khác của tài khoản bạn (trừ trình duyệt đang mở) sẽ bị chấm dứt tức thời. Dùng ngay khi nghi mất thiết bị."),
      action: t("Hủy tất cả phiên khác"),
      danger: true,
      surface: "ops",
    });
    if (yes) others.mutate();
  }
  const isLive = (session: AdminSession) => !session.revoked_at && new Date(session.expires_at).getTime() > Date.now();
  const live = data.sessions.filter(isLive);
  const ended = data.sessions.filter(session => !isLive(session));
  const activeOthers = live.filter(session => session.id !== me.data?.session_id).length;
  const attestation = overview.data?.attestation;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label={t("Vai trò SOC")} value={data.policy.admin_role} hint={`Scopes: ${data.policy.scopes.join(", ")}`} />
        <Metric label="Token TTL" value={`${data.policy.token_ttl_seconds}s`} hint={t("Ngắn hạn & gắn khóa DPoP")} />
        <Metric label="Session TTL" value={`${data.policy.session_ttl_seconds}s`} hint={t("Kiểm tra trên mọi RPC")} />
        <Metric label="RFC 9449 DPoP" value={data.policy.dpop_required ? t("Bắt buộc") : t("Tắt")} hint={t("Chống phát lại Bearer")} />
      </div>

      <LabModule
        code="DPOP · SESSIONS"
        title={t("Vai trò bảo mật & Phiên DPoP đang hoạt động")}
        subtitle={t("Phiên quản trị gắn cặp khóa P-256 không thể trích xuất tại trình duyệt — có thể thu hồi tức thời từng phiên.")}
        icon={<SectionGlyph id="access" size={20} />}
        badge={<Badge tone="quiet">{t("{0} đang mở", live.length)}</Badge>}
        action={
          <Button variant="danger" className="min-h-11 px-3 text-xs" disabled={!activeOthers || others.isPending} onClick={() => void askOthers()}>
            {t("Hủy {0} phiên khác", activeOthers)}
          </Button>
        }
        defaultOpen={true}
      >
        <div className="space-y-4">
          <Table columns={[t("Vai trò"), t("Phạm vi"), t("Cấp lúc"), t("Trạng thái")]} empty={!data.roles.length}>
            {data.roles.map(role => (
              <Row key={`${role.role}-${role.granted_at}`}>
                <Cell><Badge tone={toneFor(role.role)}>{role.role}</Badge></Cell>
                <Cell><Mono>{role.scope}</Mono></Cell>
                <Cell><When value={role.granted_at} /></Cell>
                <Cell>{role.revoked_at ? <Badge tone="alert">{t("đã thu hồi")}</Badge> : <Badge tone="quiet">{t("đang hiệu lực")}</Badge>}</Cell>
              </Row>
            ))}
          </Table>

          {(revoke.error || others.error) ? <p role="alert" className="text-xs text-[var(--ops-danger)]">{errorText(revoke.error ?? others.error)}</p> : null}
          {others.data && <p role="status" className="text-xs font-semibold text-[var(--ops-ok)]">{t("Đã hủy {0} phiên khác.", others.data.revoked)}</p>}
          <SessionTable sessions={live} current={me.data?.session_id} busy={revoke.isPending} onRevoke={id => void askRevoke(id)} empty={t("Chưa có phiên nào đang mở.")} />
        </div>
      </LabModule>

      <LabModule
        code="EDGE · HMAC"
        title={t("Xác thực Gateway → PostgreSQL (DB Attestation)")}
        subtitle={t("Chữ ký HMAC-SHA256 kèm dấu thời gian 60 giây trên từng lời gọi RPC (X-Crypto-Gateway · CR-06).")}
        icon={<SectionGlyph id="keys" size={20} />}
        badge={<Badge tone={attestation === "enforced" ? "quiet" : attestation === "off" ? "alert" : "quiet"}>{attestation ?? "…"}</Badge>}
        defaultOpen={true}
      >
        <p className="text-xs leading-5 text-[var(--ops-muted)]">
          {attestation === "enforced"
            ? t("PostgreSQL từ chối mọi lời gọi hàm bảo mật không kèm chứng thực HMAC hợp lệ từ Cloudflare Worker Gateway (hạn 60 giây). Kẻ tấn công dù đánh cắp được JWT đăng nhập vẫn không thể gọi thẳng DB né Gateway.")
            : t("Chế độ bắt buộc HMAC đang tắt: DB vẫn kiểm tra vai trò admin và phiên DPoP, nhưng chưa chặn lời gọi đi thẳng vào RPC né Gateway.")}
        </p>
        {attestation !== "enforced" && (
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs leading-5 text-[var(--ops-muted)]">
            <li>{t("Đặt secret ngẫu nhiên ≥ 32 ký tự trên Worker:")} <Mono>npx wrangler secret put CRYPTO_DB_GATEWAY_SECRET</Mono></li>
            <li>{t("Đồng bộ cùng giá trị vào PostgreSQL:")} <Mono>select public.crypto_set_gateway_secret('…');</Mono></li>
            <li>{t("Tải lại trang này để xác nhận trạng thái chuyển xanh (enforced).")}</li>
          </ol>
        )}
        <p className="mt-3 text-xs text-[var(--ops-muted)]">{t("Mọi sự kiện trong chuỗi Audit đều gắn kèm request_id từ Gateway; quy tắc H10 tự động đối chiếu để bắt các lượt ghi thẳng DB né Gateway.")}</p>
      </LabModule>

      {api.passkeys && (
        <LabModule
          code="AUTH · PASSKEY"
          title={t("Khóa bảo mật Passkey (WebAuthn)")}
          subtitle={t("Xác thực bước hai mở phiên SOC 8 giờ (rảnh 30 phút tự đóng) gắn với khóa DPoP của trình duyệt.")}
          icon={<SectionGlyph id="keys" size={20} />}
          badge={
            <Badge tone={passkeys.data?.items.length ? "quiet" : passkeys.data?.passkey_required ? "critical" : "ink"}>
              {passkeys.data?.items.length ? t("{0} khóa", passkeys.data.items.length) : t("chưa đăng ký")}
            </Badge>
          }
          defaultOpen={true}
        >
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[var(--ops-muted)]">
            <Badge tone={passkeys.data?.passkey_required ? "ink" : "quiet"}>
              {passkeys.data?.passkey_required ? t("Bắt buộc Passkey") : t("Đang mở rộng")}
            </Badge>
            {passkeys.data?.bootstrap_open ? <Badge tone="ink">{t("Khung giờ đăng ký đang mở")}</Badge> : null}
            {me.data?.acr ? <Mono>acr={me.data.acr}</Mono> : null}
          </div>
          {webauthnSupported() && api.registerPasskey ? (
            <form
              className="mb-4 flex flex-wrap items-center gap-2"
              onSubmit={event => {
                event.preventDefault();
                registerPasskey.mutate(passkeyLabel);
              }}
            >
              <input
                type="text"
                value={passkeyLabel}
                onChange={event => setPasskeyLabel(event.target.value)}
                placeholder={t("Tên thiết bị (ví dụ: YubiKey, Laptop)…")}
                aria-label={t("Tên thiết bị Passkey")}
                maxLength={80}
                className="min-h-11 min-w-[220px] flex-1 rounded-[7px] border border-[var(--ops-line)] bg-[var(--ops-panel)] px-3 text-sm text-[var(--ops-ink)]"
              />
              <Button variant="primary" type="submit" disabled={registerPasskey.isPending}>
                {registerPasskey.isPending ? t("Đang đăng ký…") : t("Đăng ký Passkey")}
              </Button>
            </form>
          ) : (
            <p className="mb-3 text-xs text-[var(--ops-muted)]">{t("Trình duyệt này không hỗ trợ WebAuthn.")}</p>
          )}
          {registerPasskey.error ? <p role="alert" className="mb-3 text-xs text-[var(--ops-danger)]">{errorText(registerPasskey.error)}</p> : null}
          {revokePasskey.error ? <p role="alert" className="mb-3 text-xs text-[var(--ops-danger)]">{errorText(revokePasskey.error)}</p> : null}
          <Table
            columns={[t("Thiết bị"), t("Thuật toán"), t("Bộ đếm"), t("Dùng gần nhất"), ""]}
            empty={!passkeys.data?.items.length}
            emptyText={t("Chưa có Passkey nào. Mở khung giờ bootstrap trong SQL để đăng ký khóa đầu tiên.")}
          >
            {(passkeys.data?.items ?? []).map(item => (
              <Row key={item.id}>
                <Cell><b>{item.label}</b><div className="text-[var(--ops-muted)]"><Mono>{short(item.credential_id, 14)}</Mono></div></Cell>
                <Cell><Mono>{item.alg}</Mono></Cell>
                <Cell><Mono>{item.sign_count}</Mono></Cell>
                <Cell>{item.last_used_at ? <When value={item.last_used_at} /> : <span className="text-[var(--ops-muted)]">—</span>}</Cell>
                <Cell>
                  {api.revokePasskey ? (
                    <Button
                      variant="ghost"
                      className="min-h-11 px-2.5 py-1 text-xs"
                      disabled={revokePasskey.isPending}
                      onClick={() => revokePasskey.mutate(item.id)}
                    >
                      {t("Thu hồi")}
                    </Button>
                  ) : null}
                </Cell>
              </Row>
            ))}
          </Table>
        </LabModule>
      )}

      {ended.length > 0 && (
        <LabModule
          code="DPOP · HISTORY"
          title={t("Phiên đã kết thúc / bị hủy")}
          subtitle={t("{0} phiên quản trị trước đó.", ended.length)}
          icon={<SectionGlyph id="accounts" size={20} />}
          badge={<Badge>{ended.length}</Badge>}
          defaultOpen={false}
        >
          <SessionTable sessions={ended} current={me.data?.session_id} busy onRevoke={() => undefined} empty="" />
        </LabModule>
      )}

      <LabModule
        code="DPOP · EVENTS"
        title={t("Sự kiện cấp phiên & phân quyền")}
        subtitle={t("{0} sự kiện mới nhất.", Math.min(data.events.length, 20))}
        icon={<SectionGlyph id="telemetry" size={20} />}
        badge={<Badge>{Math.min(data.events.length, 20)}</Badge>}
        defaultOpen={false}
      >
        <Table columns={[t("Thời điểm"), t("Loại sự kiện"), t("Tuyến"), t("Quyết định"), t("Lý do")]} empty={!data.events.length} scroll>
          {data.events.slice(0, 20).map(event => (
            <Row key={event.id}>
              <Cell><When value={event.event_time} /></Cell>
              <Cell>{event.event_type}</Cell>
              <Cell><Mono>{event.route ?? "—"}</Mono></Cell>
              <Cell><Badge tone={toneFor(event.decision)}>{event.decision}</Badge></Cell>
              <Cell>{event.reason ?? "—"}</Cell>
            </Row>
          ))}
        </Table>
      </LabModule>
    </div>
  );
}
