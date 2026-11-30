import { useQuery } from "@tanstack/react-query";
import { Ban, HeartHandshake, Image, MessageSquareX, Music, Trash2, UserMinus, UserPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { isSafeAvatarSrc } from "../../../../kernel/avatar";
import { Button } from "../../../../kernel/ui/Button";
import type { CryptoConsoleApi } from "../../domain/CryptoGateway";
import { FEATURES, nameOf, ROLES, type AccountChange, type AccountDetail } from "../../domain/Account";
import { Field, inputClass } from "../parts";
import { Badge, InlineSkeleton, Json, key, Mono, time } from "../ui";
import { Initial } from "./AccountList";

// The tabs of one account. Each panel only shows and asks; the change itself goes through `ask`,
// which confirms it with a reason and sends it to the gateway.

export interface PanelProps { detail: AccountDetail; ask: (change: AccountChange) => void; api: CryptoConsoleApi }

const small = "min-h-11 px-3 text-xs";

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border-2 border-dashed border-[var(--border)] p-4 text-center text-sm text-[var(--muted)]">{children}</p>;
}

function Block({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{title}</h3>{action}</div>
    {children}
  </section>;
}

function PersonLine({ person, children, aside }: { person: { display_name: string; username: string | null }; children?: ReactNode; aside?: ReactNode }) {
  return <li className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-[var(--border)] p-2.5">
    <Initial name={nameOf(person)} size="size-8" />
    <span className="min-w-0 flex-1"><b className="block truncate text-sm">{nameOf(person)}</b><span className="block truncate text-xs text-[var(--muted)]">{person.username ? `@${person.username}` : "no username"}{aside}</span></span>
    <span className="flex flex-wrap gap-1.5">{children}</span>
  </li>;
}

export function ProfilePanel({ detail, ask }: PanelProps) {
  const { profile } = detail;
  const [form, setForm] = useState({ display_name: profile.display_name, username: profile.username ?? "", bio: profile.bio ?? "" });
  const changed = Object.fromEntries(Object.entries(form).filter(([name, value]) => value.trim() !== ((profile as unknown as Record<string, string | null>)[name] ?? "")));
  const set = (name: keyof typeof form) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [name]: event.target.value }));
  return <div className="space-y-5">
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={event => {
      event.preventDefault();
      if (Object.keys(changed).length) ask({ action: "profile.update", args: changed, title: "Save profile", body: `Changes ${Object.keys(changed).join(", ").replace(/_/g, " ")}.` });
    }}>
      <Field label="Display name"><input className={inputClass} value={form.display_name} onChange={set("display_name")} maxLength={80} /></Field>
      <Field label="Username" hint="Lower case; must be free."><input className={inputClass} value={form.username} onChange={set("username")} maxLength={30} /></Field>
      <div className="sm:col-span-2"><Field label="Bio"><textarea className={`${inputClass} min-h-20 py-2`} value={form.bio} onChange={set("bio")} maxLength={300} /></Field></div>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <Button type="submit" disabled={!Object.keys(changed).length}>Save profile</Button>
        <Button variant="ghost" className="border border-[var(--border)]" onClick={() => setForm({ display_name: profile.display_name, username: profile.username ?? "", bio: profile.bio ?? "" })} disabled={!Object.keys(changed).length}>Undo edits</Button>
      </div>
    </form>
    <Block title="Picture" action={profile.avatar_url && <Button variant="ghost" className={`${small} border border-[var(--border)]`} onClick={() => ask({ action: "profile.clear_avatar", title: "Remove picture", body: "The profile picture is removed; the account can set a new one.", danger: true })}><Trash2 size={13} /> Remove picture</Button>}>
      {isSafeAvatarSrc(profile.avatar_url) ? <img src={profile.avatar_url} alt="" loading="lazy" decoding="async" className="size-16 rounded-2xl object-cover" /> : <p className="text-sm text-[var(--muted)]">No picture.</p>}
    </Block>
    <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-3">
      <div><dt className="text-[var(--muted)]">Account id</dt><dd><Mono>{profile.id}</Mono></dd></div>
      <div><dt className="text-[var(--muted)]">Joined</dt><dd>{time(profile.created_at)}</dd></div>
      <div><dt className="text-[var(--muted)]">Time zone</dt><dd>{profile.timezone}</dd></div>
      <div><dt className="text-[var(--muted)]">Birthday</dt><dd>{profile.birthday ?? "—"}</dd></div>
      <div><dt className="text-[var(--muted)]">Groups</dt><dd>{detail.groups.length ? detail.groups.map(group => `${group.name} (${group.role})`).join(", ") : "—"}</dd></div>
      <div><dt className="text-[var(--muted)]">Messages sent</dt><dd>{detail.counts.messages}</dd></div>
    </dl>
  </div>;
}

export function PermissionsPanel({ detail, ask }: PanelProps) {
  const [custom, setCustom] = useState("");
  const name = nameOf(detail.profile);
  const activeRole = (role: string) => detail.roles.some(item => item.role === role && !item.revoked_at);
  const activeFeature = (feature: string) => detail.features.some(item => item.feature === feature && !item.revoked_at);
  const features = [...new Set([...Object.keys(FEATURES), ...detail.features.map(item => item.feature)])];
  return <div className="space-y-6">
    <Block title="Roles">
      <ul className="space-y-2">
        {Object.entries(ROLES).map(([role, info]) => {
          const on = activeRole(role);
          const since = detail.roles.find(item => item.role === role && !item.revoked_at);
          return <li key={role} className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-[var(--border)] p-3">
            <span className="min-w-0 flex-1"><b className="text-sm">{info.label}</b> <Badge tone={on ? "violet" : "slate"}>{on ? "granted" : "not granted"}</Badge>
              <span className="mt-0.5 block text-xs text-[var(--muted)]">{info.note}{since ? ` Since ${time(since.granted_at)}${since.granted_by ? ` by @${since.granted_by}` : ""}.` : ""}</span></span>
            <Button variant={on ? "ghost" : "secondary"} className={`${small} ${on ? "border-2 border-[var(--border)]" : ""}`}
              onClick={() => ask(on
                ? { action: "role.revoke", args: { role }, title: `Remove ${info.label}`, body: role === "crypto_admin" ? `${name} loses CryptoTrust at their next request; their console sessions end now.` : "The role is marked as removed.", danger: true }
                : { action: "role.grant", args: { role }, title: `Grant ${info.label}`, body: role === "crypto_admin" ? `${name} can open CryptoTrust and change every account, including yours.` : "The role is recorded for this account." })}>
              {on ? "Remove" : "Grant"}
            </Button>
          </li>;
        })}
      </ul>
    </Block>
    <Block title="Features">
      <ul className="space-y-2">
        {features.map(feature => {
          const on = activeFeature(feature);
          return <li key={feature} className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-[var(--border)] p-3">
            <span className="min-w-0 flex-1"><Mono>{feature}</Mono> <Badge tone={on ? "green" : "slate"}>{on ? "on" : "off"}</Badge><span className="mt-0.5 block text-xs text-[var(--muted)]">{FEATURES[feature] ?? "A feature named by hand."}</span></span>
            <Button variant={on ? "ghost" : "secondary"} className={`${small} ${on ? "border-2 border-[var(--border)]" : ""}`}
              onClick={() => ask(on
                ? { action: "feature.revoke", args: { feature }, title: `Turn off ${feature}`, body: "The data stays; the account cannot reach it until the feature is given again.", danger: true }
                : { action: "feature.grant", args: { feature }, title: `Turn on ${feature}`, body: "The account sees the feature at once." })}>
              {on ? "Turn off" : "Turn on"}
            </Button>
          </li>;
        })}
      </ul>
      <form className="flex flex-wrap gap-2" onSubmit={event => {
        event.preventDefault();
        const feature = custom.trim();
        if (/^[a-z][a-z_]{1,39}$/.test(feature)) ask({ action: "feature.grant", args: { feature }, title: `Turn on ${feature}`, body: "The account gets a feature named by hand." });
      }}>
        <input aria-label="Feature name" className={`${inputClass} min-w-0 flex-1 sm:max-w-xs`} value={custom} onChange={event => setCustom(event.target.value)} placeholder="feature_name" pattern="[a-z][a-z_]{1,39}" />
        <Button type="submit" variant="ghost" className="border-2 border-[var(--border)]">Turn on another feature</Button>
      </form>
    </Block>
  </div>;
}

function FriendPicker({ api, exclude, onPick }: { api: CryptoConsoleApi; exclude: Set<string>; onPick: (person: { id: string; display_name: string; username: string | null }) => void }) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const found = useQuery({ queryKey: key("accounts", "pick", submitted), queryFn: () => api.accounts({ query: submitted, limit: 8 }), enabled: submitted.length > 1 });
  const items = (found.data?.items ?? []).filter(item => !exclude.has(item.id));
  return <div className="space-y-2 rounded-xl border-2 border-[var(--field-line)] bg-[var(--soft)] p-3">
    <form className="flex gap-2" onSubmit={event => { event.preventDefault(); setSubmitted(query.trim()); }}>
      <input aria-label="Find the other account" className={inputClass} value={query} onChange={event => setQuery(event.target.value)} placeholder="Find the other account" />
      <Button type="submit" variant="secondary" className="shrink-0">Find</Button>
    </form>
    {found.isFetching ? <InlineSkeleton lines={2} label="Searching accounts…" /> : submitted.length > 1 && !items.length ? <p className="text-xs text-[var(--muted)]">No other account matches.</p> : null}
    <ul className="space-y-1">{items.map(item => <li key={item.id}>
      <button type="button" onClick={() => onPick(item)} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-[var(--surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"><UserPlus size={14} aria-hidden /> <span className="truncate">{nameOf(item)}</span> <span className="truncate text-xs text-[var(--muted)]">{item.username ? `@${item.username}` : ""}</span></button>
    </li>)}</ul>
  </div>;
}

export function FriendsPanel({ detail, ask, api }: PanelProps) {
  const [adding, setAdding] = useState(false);
  const name = nameOf(detail.profile);
  const accepted = detail.friends.filter(friend => friend.status === "accepted");
  const other = detail.friends.filter(friend => friend.status !== "accepted");
  const exclude = new Set([detail.profile.id, ...accepted.map(friend => friend.id)]);
  const remove = (friend: { id: string } & Parameters<typeof nameOf>[0], pending = false): AccountChange => ({
    action: "friend.remove", args: { other_id: friend.id }, danger: true,
    title: pending ? "Remove request" : "End friendship",
    body: pending ? `The request between ${name} and ${nameOf(friend)} is removed.` : `${name} and ${nameOf(friend)} stop being friends; what they shared with each other stops too.`,
  });
  return <div className="space-y-6">
    <Block title={`Friends · ${accepted.length}`} action={<Button variant="secondary" className={small} onClick={() => setAdding(value => !value)} aria-expanded={adding}><UserPlus size={13} /> Make friends with…</Button>}>
      {adding && <FriendPicker api={api} exclude={exclude} onPick={person => { setAdding(false); ask({ action: "friend.add", args: { other_id: person.id }, title: "Make friends", body: `${name} and ${nameOf(person)} become friends without a request.` }); }} />}
      {accepted.length ? <ul className="space-y-1.5">{accepted.map(friend => <PersonLine key={friend.id} person={friend} aside={<> · since {time(friend.since)}{friend.relationship ? <> · <b>{friend.relationship}</b></> : null}</>}>
        {friend.relationship && <Button variant="ghost" className={`${small} border border-[var(--border)]`} onClick={() => ask({ action: "relationship.remove", args: { other_id: friend.id }, title: "Remove label", body: `The label "${friend.relationship}" between ${name} and ${nameOf(friend)} is removed; they stay friends.`, danger: true })}><HeartHandshake size={13} /> Remove label</Button>}
        <Button variant="ghost" className={`${small} border border-red-500/40 text-red-700 dark:text-red-300`} onClick={() => ask(remove(friend))}><UserMinus size={13} /> End</Button>
      </PersonLine>)}</ul> : <Empty>No friends yet.</Empty>}
    </Block>
    {other.length > 0 && <Block title={`Requests and past requests · ${other.length}`}>
      <ul className="space-y-1.5">{other.map(friend => <PersonLine key={friend.id} person={friend} aside={<> · {friend.direction === "sent" ? "sent by this account" : "received"} · <b>{friend.status}</b></>}>
        <Button variant="ghost" className={`${small} border border-[var(--border)]`} onClick={() => ask(remove(friend, true))}>Remove</Button>
      </PersonLine>)}</ul>
    </Block>}
    {detail.blocks.length > 0 && <Block title={`Blocks · ${detail.blocks.length}`}>
      <ul className="space-y-1.5">{detail.blocks.map(block => <PersonLine key={`${block.id}-${block.direction}`} person={block} aside={<> · {block.direction === "blocks" ? "blocked by this account" : "blocks this account"}</>}>
        <Button variant="ghost" className={`${small} border border-[var(--border)]`} onClick={() => ask({ action: "block.remove", args: { other_id: block.id }, title: "Remove block", body: `The block between ${name} and ${nameOf(block)} is removed in both directions.`, danger: true })}><Ban size={13} /> Unblock</Button>
      </PersonLine>)}</ul>
    </Block>}
  </div>;
}

export function ContentPanel({ detail, ask }: PanelProps) {
  const { posts, comments, moments, counts } = detail;
  return <div className="space-y-6">
    <Block title={`Posts · ${counts.posts}${counts.posts > posts.length ? ` (newest ${posts.length})` : ""}`}>
      {posts.length ? <ul className="space-y-1.5">{posts.map(post => <li key={post.id} className="flex flex-wrap items-start gap-3 rounded-xl border-2 border-[var(--border)] p-3">
        <span className="min-w-0 flex-1 basis-52">
          <span className="block whitespace-pre-wrap break-words text-sm">{post.body || <i className="text-[var(--muted)]">no text</i>}</span>
          <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">{time(post.created_at)}{post.has_photo && <span className="inline-flex items-center gap-1"><Image size={12} aria-hidden /> photo</span>}{post.music && <span className="inline-flex items-center gap-1"><Music size={12} aria-hidden /> {post.music}</span>}<span>{post.reactions} reactions · {post.comments} comments</span></span>
        </span>
        <Button variant="ghost" className={`${small} border-2 border-red-500/40 text-red-700 dark:text-red-300`} onClick={() => ask({ action: "post.delete", args: { post_id: post.id }, title: "Delete post", body: `The post of ${time(post.created_at)}, its reactions and comments are deleted for everyone.`, danger: true })}><Trash2 size={13} /> Delete</Button>
      </li>)}</ul> : <Empty>No posts.</Empty>}
    </Block>
    <Block title={`Comments · ${counts.comments}`}>
      {comments.length ? <ul className="space-y-1.5">{comments.map(comment => <li key={comment.id} className="flex flex-wrap items-start gap-3 rounded-xl border-2 border-[var(--border)] p-3">
        <span className="min-w-0 flex-1 basis-52"><span className="block break-words text-sm">{comment.body}</span><span className="mt-1 block text-xs text-[var(--muted)]">{time(comment.created_at)} · under a post of {comment.post_author ? `@${comment.post_author}` : "an account"}</span></span>
        <Button variant="ghost" className={`${small} border-2 border-red-500/40 text-red-700 dark:text-red-300`} onClick={() => ask({ action: "comment.delete", args: { comment_id: comment.id }, title: "Delete comment", body: "The comment is deleted for everyone.", danger: true })}><MessageSquareX size={13} /> Delete</Button>
      </li>)}</ul> : <Empty>No comments.</Empty>}
    </Block>
    <Block title={`24-hour photos · ${counts.moments}`}>
      {moments.length ? <ul className="space-y-1.5">{moments.map(moment => <li key={moment.id} className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-[var(--border)] p-3">
        <span className="min-w-0 flex-1"><span className="block text-sm">{moment.caption || <i className="text-[var(--muted)]">no caption</i>}</span><span className="text-xs text-[var(--muted)]">{time(moment.created_at)} · {moment.audience} · {moment.live ? "visible now" : "expired"}</span></span>
        <Button variant="ghost" className={`${small} border-2 border-red-500/40 text-red-700 dark:text-red-300`} onClick={() => ask({ action: "moment.delete", args: { moment_id: moment.id }, title: "Delete photo", body: "The photo is taken down for everyone who could see it.", danger: true })}><Trash2 size={13} /> Delete</Button>
      </li>)}</ul> : <Empty>No 24-hour photos.</Empty>}
    </Block>
  </div>;
}

const actionLabel = (action: string) => action.replace(".", " · ").replace(/_/g, " ");

export function HistoryPanel({ detail }: PanelProps) {
  if (!detail.admin_actions.length) return <Empty>No admin has changed this account yet. Opening it is recorded in the Audit log.</Empty>;
  return <ol className="space-y-2">
    {detail.admin_actions.map(entry => <li key={entry.id} className="rounded-xl border-2 border-[var(--border)] p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2"><Badge tone="violet">{actionLabel(entry.action)}</Badge><span className="text-[var(--muted)]">{time(entry.event_time)} · by {entry.actor ? `@${entry.actor}` : "an admin"} · event #{entry.id}</span></div>
      <p className="mt-1.5"><b>Reason:</b> {entry.reason}</p>
      {(entry.detail.before !== undefined || entry.detail.after !== undefined) && <details className="mt-1.5"><summary className="list-item min-h-11 cursor-pointer py-3 text-[var(--muted)]">Before and after</summary><div className="mt-1"><Json value={{ before: entry.detail.before, after: entry.detail.after }} /></div></details>}
    </li>)}
  </ol>;
}
