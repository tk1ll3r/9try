import { useId, useState, type FormEvent, type ReactNode } from "react";
import { t } from "../../../../kernel/i18n";
import { Button } from "../../../../kernel/ui/Button";
import { DialogPanel } from "../../../../kernel/ui/DialogPanel";
import type { AccountAction, SecurityRole } from "../../domain/Admin";
import { useAct, useAdmin } from "../parts";

/** Every account operation executable from /admin; each requires confirmation & a written reason audited in both logs. */
export type Pending =
  | { kind: "suspend" } | { kind: "unsuspend" } | { kind: "sign_out" } | { kind: "profile" } | { kind: "clear_avatar" }
  | { kind: "role_grant"; role: SecurityRole; executeApproved?: boolean }
  | { kind: "role_revoke"; role: SecurityRole }
  | { kind: "grant"; feature: string; executeApproved?: boolean }
  | { kind: "revoke"; feature: string }
  | { kind: "friend_add" | "friend_remove" | "relationship_remove" | "block_remove"; otherId: string; otherName: string; pending?: boolean; relationship?: string | null }
  | { kind: "post_delete"; postId: string; excerpt: string }
  | { kind: "post_pin"; postId: string; pinned: boolean }
  | { kind: "comment_delete"; commentId: string }
  | { kind: "moment_delete"; momentId: string }
  | { kind: "purge" } | { kind: "notify" } | { kind: "push_reset" }
  | { kind: "mute" } | { kind: "unmute" }
  | { kind: "delete"; executeApproved?: boolean };

export interface Target { id: string; name: string; username: string | null; displayName?: string; bio?: string | null }

export const featureNames: Record<string, string> = {
  app_admin: t("Admin phụ"),
  couple_expenses: t("Sổ chi tiêu"),
};

export const roleNames: Record<SecurityRole, { label: string; note: string }> = {
  crypto_admin: { label: t("Quản trị CryptoTrust"), note: t("Mở bảng điều khiển bảo mật CryptoTrust (/crypto), xoay khóa, chặn nguồn và cấp vai trò bảo mật.") },
  security_auditor: { label: t("Kiểm toán bảo mật"), note: t("Vai trò kiểm toán viên được ghi nhận trong chuỗi bảo mật.") },
};

const suspensions: [hours: 0 | 1 | 24 | 168 | 720, label: string][] = [[1, t("1 giờ")], [24, t("24 giờ")], [168, t("7 ngày")], [720, t("30 ngày")], [0, t("Tới khi mở khóa")]];
const mutes: [minutes: number, label: string][] = [[60, t("1 giờ")], [1440, t("24 giờ")], [10080, t("7 ngày")], [43200, t("30 ngày")]];
const purges: [days: number, label: string][] = [[1, t("24 giờ qua")], [7, t("7 ngày qua")], [30, t("30 ngày qua")], [90, t("90 ngày qua")]];

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <label htmlFor={id} className="grid gap-1 text-sm font-semibold">{label}{children(id)}</label>;
}

/** The confirmation & reason modal for one account operation inside /admin. */
export function ActionDialog({ target, pending, onClose, onDeleted }: { target: Target; pending: Pending; onClose(): void; onDeleted?(): void }) {
  const admin = useAdmin();
  const { run, busy } = useAct();
  const [reason, setReason] = useState("");
  const [hours, setHours] = useState<0 | 1 | 24 | 168 | 720>(24);
  const [minutes, setMinutes] = useState(1440);
  const [days, setDays] = useState(7);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [displayName, setDisplayName] = useState(target.displayName ?? target.name);
  const [username, setUsername] = useState(target.username ?? "");
  const [bio, setBio] = useState(target.bio ?? "");
  const [typed, setTyped] = useState("");
  const name = target.name || t("người này");
  const expected = (target.username || target.displayName || target.name).toLowerCase();

  const spec = ((): { title: string; description: string; confirm: string; danger?: boolean; fields?: ReactNode; reasonOptional?: boolean; ready?: boolean } => {
    switch (pending.kind) {
      case "suspend": return {
        title: t("Khóa {0}?", name), danger: true, confirm: t("Khóa tài khoản"),
        description: t("Người này bị đăng xuất khỏi mọi thiết bị và không đăng nhập được cho tới khi hết hạn. Những gì họ đã đăng vẫn còn."),
        fields: <Field label={t("Thời hạn")}>{id => <select id={id} className="field" value={hours} onChange={event => setHours(Number(event.target.value) as typeof hours)}>
          {suspensions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</Field> };
      case "unsuspend": return { title: t("Mở khóa {0}?", name), confirm: t("Mở khóa"), description: t("Người này đăng nhập lại được ngay.") };
      case "sign_out": return { title: t("Đăng xuất {0} khỏi mọi thiết bị?", name), confirm: t("Đăng xuất"),
        description: t("Mọi phiên đăng nhập kết thúc; phiên đang mở dừng trong vòng một giờ. Họ vẫn đăng nhập lại được.") };
      case "profile": return {
        title: t("Sửa hồ sơ của {0}", name), confirm: t("Lưu hồ sơ"), description: t("Dùng khi tên hoặc @username vi phạm điều khoản."),
        fields: <>
          <Field label={t("Tên hiển thị")}>{id => <input id={id} className="field" maxLength={60} value={displayName} onChange={event => setDisplayName(event.target.value)} />}</Field>
          <Field label="@username">{id => <input id={id} className="field" maxLength={30} value={username} onChange={event => setUsername(event.target.value)} />}</Field>
          <Field label={t("Giới thiệu")}>{id => <textarea id={id} className="field min-h-20" maxLength={300} value={bio} onChange={event => setBio(event.target.value)} />}</Field>
        </> };
      case "clear_avatar": return { title: t("Gỡ ảnh đại diện của {0}?", name), confirm: t("Gỡ ảnh"), danger: true, description: t("Ảnh biến khỏi hồ sơ; người này đặt ảnh khác được.") };
      case "role_grant": {
        const needsApproval = pending.role === "crypto_admin" && !pending.executeApproved;
        return {
          title: t("Cấp {0} cho {1}?", roleNames[pending.role].label, name),
          confirm: needsApproval ? t("Gửi yêu cầu duyệt") : t("Cấp vai trò"),
          description: needsApproval
            ? t("Cấp quyền CryptoTrust cần duyệt hai người. Yêu cầu sẽ gửi sang hàng đợi CryptoTrust để quản trị viên thứ hai phê duyệt.")
            : pending.role === "crypto_admin"
              ? t("{0} sẽ mở được CryptoTrust SOC và có quyền bảo mật cao nhất tương đương bạn.", name)
              : roleNames[pending.role].note,
        };
      }
      case "role_revoke": return {
        title: t("Thu {0} của {1}?", roleNames[pending.role].label, name), confirm: t("Thu vai trò"), danger: true,
        description: pending.role === "crypto_admin"
          ? t("Mọi phiên CryptoTrust DPoP đang mở của {0} sẽ bị thu hồi ngay lập tức.", name)
          : t("Vai trò này sẽ bị đánh dấu thu hồi trong nhật ký bảo mật.") };
      case "grant": {
        const label = featureNames[pending.feature] ?? pending.feature;
        const needsApproval = pending.feature === "app_admin" && !pending.executeApproved;
        return {
          title: t("Cấp {0} cho {1}?", label, name),
          confirm: needsApproval ? t("Gửi yêu cầu duyệt") : t("Cấp quyền"),
          description: needsApproval
            ? t("Cấp quyền quản trị ứng dụng cần duyệt hai người. Yêu cầu sẽ gửi sang CryptoTrust để phê duyệt trong vòng 24 giờ.")
            : pending.feature === "app_admin"
              ? t("Người này thấy và làm được mọi thứ trong trang Quản trị.")
              : pending.feature === "couple_expenses"
                ? t("Người này mở được Sổ chi tiêu.")
                : t("Tính năng {0} sẽ bật ngay với tài khoản này.", pending.feature),
        };
      }
      case "revoke": {
        const label = featureNames[pending.feature] ?? pending.feature;
        return {
          title: t("Thu {0} của {1}?", label, name), confirm: t("Thu quyền"), danger: true,
          description: t("Quyền này tắt ngay ở lần tải trang sau của họ."),
        };
      }
      case "friend_add": return {
        title: t("Kết bạn {0} với {1}?", name, pending.otherName), confirm: t("Kết bạn ngay"),
        description: t("Hai tài khoản sẽ trở thành bạn bè ngay lập tức mà không cần lời mời."),
      };
      case "friend_remove": return {
        title: pending.pending ? t("Xóa lời mời với {0}?", pending.otherName) : t("Hủy kết bạn giữa {0} và {1}?", name, pending.otherName),
        confirm: pending.pending ? t("Xóa lời mời") : t("Hủy kết bạn"), danger: true,
        description: pending.pending
          ? t("Lời mời kết bạn giữa hai người sẽ bị xóa.")
          : t("Hai tài khoản ngừng là bạn bè; các chia sẻ trực tiếp giữa họ cũng dừng lại."),
      };
      case "relationship_remove": return {
        title: t("Gỡ nhãn quan hệ với {0}?", pending.otherName), confirm: t("Gỡ nhãn"), danger: true,
        description: t("Nhãn quan hệ “{0}” sẽ bị gỡ; hai người vẫn giữ tình trạng bạn bè.", pending.relationship || ""),
      };
      case "block_remove": return {
        title: t("Gỡ chặn giữa {0} và {1}?", name, pending.otherName), confirm: t("Gỡ chặn"), danger: true,
        description: t("Trạng thái chặn theo cả hai chiều giữa hai tài khoản sẽ được xóa."),
      };
      case "post_delete": return {
        title: t("Gỡ bài viết của {0}?", name), confirm: t("Gỡ bài viết"), danger: true,
        description: t("Bài viết, cảm xúc và bình luận của nó sẽ bị xóa với mọi người và không hoàn tác được."),
      };
      case "post_pin": return {
        title: pending.pinned ? t("Ghim bài của {0} cho mọi người?", name) : t("Bỏ ghim chung bài của {0}?", name),
        confirm: pending.pinned ? t("Ghim cho mọi người") : t("Bỏ ghim chung"),
        danger: !pending.pinned,
        description: pending.pinned
          ? t("Bài viết sẽ nổi bật trên đầu Bảng tin của tất cả thành viên (tối đa 3 bài ghim chung).")
          : t("Bài viết không còn ghim nổi bật nhưng vẫn giữ nguyên trên Bảng tin."),
      };
      case "comment_delete": return {
        title: t("Xóa bình luận của {0}?", name), confirm: t("Xóa bình luận"), danger: true,
        description: t("Bình luận biến mất với mọi người và không hoàn tác được."),
      };
      case "moment_delete": return {
        title: t("Gỡ khoảnh khắc 24h của {0}?", name), confirm: t("Gỡ khoảnh khắc"), danger: true,
        description: t("Ảnh khoảnh khắc sẽ biến khỏi màn hình của mọi người ngay lập tức."),
      };
      case "purge": return {
        title: t("Dọn nội dung công khai của {0}?", name), danger: true, confirm: t("Gỡ hết"),
        description: t("Gỡ mọi tin của người này ở Kênh chung (cả trong thông báo của mọi người) và mọi điều ước công khai trong khoảng đã chọn."),
        fields: <Field label={t("Trong khoảng")}>{id => <select id={id} className="field" value={days} onChange={event => setDays(Number(event.target.value))}>
          {purges.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</Field> };
      case "notify": return {
        title: t("Gửi nhắc nhở tới {0}", name), confirm: t("Gửi"), description: t("Người này nhận một “Thông báo từ Gnouht” trong hộp thư và qua thông báo đẩy. Tối đa 5 lần mỗi ngày."),
        ready: title.trim().length >= 2,
        fields: <>
          <Field label={t("Tiêu đề")}>{id => <input id={id} className="field" required minLength={2} maxLength={80} value={title} onChange={event => setTitle(event.target.value)} />}</Field>
          <Field label={t("Lời nhắn")}>{id => <textarea id={id} className="field min-h-20" maxLength={300} value={body} onChange={event => setBody(event.target.value)} />}</Field>
        </> };
      case "push_reset": return { title: t("Gỡ thiết bị nhận thông báo của {0}?", name), confirm: t("Gỡ thiết bị"),
        description: t("Dùng khi thông báo đẩy của họ hỏng. Máy nào đã cho phép sẽ tự đăng ký lại ở lần mở app sau.") };
      case "mute": return {
        title: t("Tắt tiếng {0}?", name), confirm: t("Tắt tiếng"), danger: true,
        description: t("Người này vẫn đọc được Kênh chung nhưng không gửi được tin cho tới khi hết hạn."),
        fields: <Field label={t("Thời hạn")}>{id => <select id={id} className="field" value={minutes} onChange={event => setMinutes(Number(event.target.value))}>
          {mutes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</Field> };
      case "unmute": return { title: t("Bỏ tắt tiếng {0}?", name), confirm: t("Bỏ tắt tiếng"), description: t("Người này gửi tin ở Kênh chung được ngay."), reasonOptional: true };
      case "delete": {
        const needsApproval = !pending.executeApproved;
        return {
          title: t("Xóa hẳn tài khoản {0}?", name),
          danger: true,
          confirm: needsApproval ? t("Gửi yêu cầu duyệt") : t("Xóa hẳn tài khoản"),
          description: needsApproval
            ? t("Xóa hẳn tài khoản cần duyệt hai người trên CryptoTrust. Sau khi được duyệt, bạn sẽ quay lại đây nhập @username xác nhận để thực hiện trong 1 giờ.")
            : t("Không hoàn tác được: tài khoản, ảnh, tin nhắn, bài viết và mọi dữ liệu của họ bị xóa như khi họ tự xóa. Nhóm có người khác được giao cho thành viên vào sớm nhất."),
          ready: needsApproval ? true : typed.trim().replace(/^@/, "").toLowerCase() === expected,
          fields: needsApproval
            ? undefined
            : <Field label={t("Gõ {0} để xác nhận", target.username ? `@${target.username}` : expected)}>{id =>
                <input id={id} className="field" autoComplete="off" value={typed} onChange={event => setTyped(event.target.value)} />}</Field>,
        };
      }
    }
  })();

  const reasonReady = spec.reasonOptional || reason.trim().length >= 3;
  const ready = reasonReady && (spec.ready ?? true);
  const act = (request: AccountAction, said: (after: Record<string, any>) => string) => run(async () => {
    const answer = await admin.act(target.id, request, reason.trim());
    return said((answer.after ?? {}) as Record<string, any>);
  }, onClose);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    switch (pending.kind) {
      case "suspend": return act({ action: "account.suspend", hours }, () => t("Đã khóa {0}.", name));
      case "unsuspend": return act({ action: "account.unsuspend" }, () => t("Đã mở khóa {0}.", name));
      case "sign_out": return act({ action: "account.sign_out" }, after => t("Đã đăng xuất {0} khỏi {1} phiên.", name, after.sessions_ended ?? 0));
      case "profile": return act({ action: "profile.update", displayName: displayName.trim(), username: username.trim(), bio: bio.trim() }, () => t("Đã sửa hồ sơ của {0}.", name));
      case "clear_avatar": return act({ action: "profile.clear_avatar" }, () => t("Đã gỡ ảnh đại diện của {0}.", name));
      case "role_grant":
        if (pending.role === "crypto_admin" && !pending.executeApproved) {
          return run(async () => {
            await admin.requestApproval("role_grant", target.id, { role: "crypto_admin" }, reason.trim());
            return t("Đã gửi yêu cầu duyệt cấp {0} cho {1} lên CryptoTrust.", roleNames[pending.role].label, name);
          }, onClose);
        }
        return act({ action: "role.grant", role: pending.role }, () => t("Đã cấp {0} cho {1}.", roleNames[pending.role].label, name));
      case "role_revoke": return act({ action: "role.revoke", role: pending.role }, () => t("Đã thu {0} của {1}.", roleNames[pending.role].label, name));
      case "grant":
        if (pending.feature === "app_admin" && !pending.executeApproved) {
          return run(async () => {
            await admin.requestApproval("role_grant", target.id, { role: "app_admin" }, reason.trim());
            return t("Đã gửi yêu cầu duyệt cấp {0} cho {1} lên CryptoTrust.", featureNames[pending.feature] ?? pending.feature, name);
          }, onClose);
        }
        return act({ action: "feature.grant", feature: pending.feature }, () => t("Đã cấp {0} cho {1}.", featureNames[pending.feature] ?? pending.feature, name));
      case "revoke": return act({ action: "feature.revoke", feature: pending.feature }, () => t("Đã thu {0} của {1}.", featureNames[pending.feature] ?? pending.feature, name));
      case "friend_add": return act({ action: "friend.add", otherId: pending.otherId }, () => t("Đã kết bạn {0} với {1}.", name, pending.otherName));
      case "friend_remove": return act({ action: "friend.remove", otherId: pending.otherId }, () => t("Đã gỡ kết nối với {0}.", pending.otherName));
      case "relationship_remove": return act({ action: "relationship.remove", otherId: pending.otherId }, () => t("Đã gỡ nhãn quan hệ với {0}.", pending.otherName));
      case "block_remove": return act({ action: "block.remove", otherId: pending.otherId }, () => t("Đã gỡ chặn với {0}.", pending.otherName));
      case "post_delete": return act({ action: "post.delete", postId: pending.postId }, () => t("Đã gỡ bài viết của {0}.", name));
      case "post_pin": return run(async () => {
        await admin.pinContent("feed_post", pending.postId, pending.pinned, reason.trim());
        return pending.pinned ? t("Đã ghim bài viết cho mọi người.") : t("Đã bỏ ghim chung bài viết.");
      }, onClose);
      case "comment_delete": return act({ action: "comment.delete", commentId: pending.commentId }, () => t("Đã xóa bình luận của {0}.", name));
      case "moment_delete": return act({ action: "moment.delete", momentId: pending.momentId }, () => t("Đã gỡ khoảnh khắc của {0}.", name));
      case "purge": return act({ action: "content.purge_public", days }, after => t("Đã gỡ {0} tin và {1} điều ước.", after.messages ?? 0, after.wishes ?? 0));
      case "notify": return act({ action: "notify.send", title: title.trim(), body: body.trim() }, () => t("Đã gửi nhắc nhở tới {0}.", name));
      case "push_reset": return act({ action: "push.reset" }, after => t("Đã gỡ {0} thiết bị.", after.devices_removed ?? 0));
      case "mute": return run(async () => { await admin.mute(target.id, minutes, reason.trim()); return t("Đã tắt tiếng {0} ở Kênh chung.", name); }, onClose);
      case "unmute": return run(async () => { await admin.mute(target.id, 0, reason.trim()); return t("Đã bỏ tắt tiếng {0}.", name); }, onClose);
      case "delete":
        if (!pending.executeApproved) {
          return run(async () => {
            await admin.requestApproval("account_delete", target.id, {}, reason.trim());
            return t("Đã gửi yêu cầu duyệt xóa tài khoản {0} lên CryptoTrust.", name);
          }, onClose);
        }
        return run(async () => { await admin.deleteAccount(target.id, typed.trim(), reason.trim()); return t("Đã xóa tài khoản {0}.", name); }, () => { onClose(); onDeleted?.(); });
    }
  }

  return <DialogPanel open onOpenChange={value => { if (!value) onClose(); }} title={spec.title} description={spec.description} size="sm" busy={busy}>
    <form onSubmit={submit} className="grid gap-3">
      {spec.fields}
      <Field label={spec.reasonOptional ? t("Lý do (không bắt buộc)") : t("Lý do (bắt buộc, ghi vào nhật ký)")}>{id =>
        <input id={id} data-dialog-initial-focus className="field" required={!spec.reasonOptional} minLength={spec.reasonOptional ? 0 : 3} maxLength={300} value={reason}
          onChange={event => setReason(event.target.value)} />}</Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>{t("Thôi")}</Button>
        <Button type="submit" variant={spec.danger ? "danger" : "primary"} disabled={!ready || busy}>{spec.confirm}</Button>
      </div>
    </form>
  </DialogPanel>;
}
