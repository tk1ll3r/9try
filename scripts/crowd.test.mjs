import assert from "node:assert/strict";
import test from "node:test";
import { cleanLine, textOfResponse } from "./crowd-brain.mjs";
import { portrait } from "./crowd-face.mjs";
import { friendPairs, isLocalUrl, people } from "./crowd.mjs";

test("one hundred local people have distinct names the profile form accepts", () => {
  const roster = people(100);
  const usernames = new Set(roster.map(person => person.username));
  const emails = new Set(roster.map(person => person.email));
  const names = new Set(roster.map(person => person.displayName));
  assert.equal(usernames.size, 100);
  assert.equal(emails.size, 100);
  assert.equal(names.size, 100);
  for (const person of roster) {
    assert.match(person.username, /^[a-z0-9_]{3,20}$/);
    assert.match(person.email, /^crowd\d{3}@local\.test$/);
    assert.ok(person.displayName.length <= 80);
    assert.ok(person.bio.length <= 500);
    assert.equal(person.interests.length, 2);
  }
});

test("friendships stay inside the group and do not repeat", () => {
  const pairs = friendPairs(100);
  const seen = new Set();
  assert.equal(pairs.length, 400);
  for (const [left, right] of pairs) {
    assert.ok(left >= 0 && right < 100 && left < right);
    const key = `${left}:${right}`;
    assert.equal(seen.has(key), false);
    seen.add(key);
  }
});

test("production usernames stay short and carry the crowd_ prefix", () => {
  const roster = people(100, { emailDomain: "local.test", usernamePrefix: "crowd_" });
  assert.equal(new Set(roster.map(person => person.username)).size, 100);
  for (const person of roster) {
    assert.match(person.username, /^crowd_[a-z0-9_]{3,20}$/);
    assert.ok(person.username.length <= 20);
    assert.match(person.email, /^crowd\d{3}@local\.test$/);
  }
});

test("each portrait is a tiny unique png the profile accepts", () => {
  const faces = Array.from({ length: 100 }, (_, index) => portrait(index));
  assert.equal(new Set(faces).size, 100);
  assert.equal(portrait(4), faces[4]);
  for (const face of faces) {
    assert.match(face, /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
    assert.ok(face.length <= 3000);
    assert.equal(Buffer.from(face.slice("data:image/png;base64,".length), "base64").subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  }
});

test("a model line keeps the first sentence and drops a confession", () => {
  assert.equal(cleanLine(' "Chào buổi tối nha." Giải thích thêm'), "Chào buổi tối nha.");
  assert.equal(cleanLine("Ăn chưa"), "Ăn chưa");
  assert.equal(cleanLine("Tôi là một AI đang chào"), "");
  assert.equal(textOfResponse({ output: [
    { type: "reasoning", content: [{ type: "output_text", text: "bỏ" }] },
    { type: "message", content: [{ type: "output_text", text: "Ăn chưa" }] },
  ] }), "Ăn chưa");
});

test("the crowd refuses a remote project", () => {
  assert.equal(isLocalUrl("http://127.0.0.1:54321"), true);
  assert.equal(isLocalUrl("http://localhost:54321"), true);
  assert.equal(isLocalUrl("https://jqmkfgmfisjmqizqyyct.supabase.co"), false);
  assert.equal(isLocalUrl("https://9try.gnouht.space"), false);
});
