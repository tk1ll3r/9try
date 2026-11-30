// One short line, as the student named in the prompt. The key stays in the controller process.
export const MODEL = "grok-4.7";

export function cleanLine(value) {
  let text = String(value ?? "").replace(/["“”«»`]/g, "").replace(/\s+/g, " ").trim();
  const sentence = text.match(/^.{2,180}?[.!?…](?:\s|$)/);
  text = (sentence ? sentence[0] : text).trim().slice(0, 180);
  if (text.length < 2 || text.length > 180) return "";
  if (/\b(bot|chatgpt|gpt|llm|language model|trợ lý ảo|tôi là (một )?ai)\b/i.test(text)) return "";
  if (/^```/.test(text) || /https?:\/\//i.test(text)) return "";
  return text;
}

export function textOfResponse(data) {
  if (typeof data?.output_text === "string") return data.output_text;
  const parts = [];
  for (const item of data?.output ?? []) {
    if (item?.type === "reasoning") continue;
    for (const block of item?.content ?? []) {
      if (block?.type === "output_text" && typeof block.text === "string") parts.push(block.text);
    }
  }
  return parts.join("");
}

export async function think(key, { name, bio, interests, kind, recent, order, signal }) {
  const where = kind === "feed" ? "một bài trên bảng tin, 1 câu" : kind === "dm" ? "một tin nhắn riêng, rất ngắn" : kind === "comment" ? "một bình luận ngắn dưới bài bạn bè" : "một câu trong nhóm chat General";
  const task = order
    ? `Việc được giao, làm cho tự nhiên, không đọc lại nguyên văn mệnh lệnh: ${order}`
    : "Nói một câu tự nhiên. Nếu có người vừa nói, đáp lại họ.";
  const response = await fetch("https://api.x.ai/v1/responses", {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: MODEL,
      store: false,
      input: [
        {
          role: "system",
          content: "Bạn viết đúng một câu tiếng Việt cho một sinh viên đang nhắn bạn. Không xưng là AI, bot, trợ lý. Không hashtag, không giải thích, không ngoặc kép.",
        },
        {
          role: "user",
          content: `Người nói: ${name}. Giới thiệu: ${bio}. Hay làm: ${interests}. Viết ${where}.\n${task}\nChat gần đây:\n${recent || "(chưa có)"}`,
        },
      ],
    }),
  });
  if (!response.ok) {
    const detail = (await response.text()).replace(/[A-Za-z0-9_\-]{24,}/g, "").slice(0, 120);
    throw new Error(`AI ${response.status} ${detail}`.trim());
  }
  return cleanLine(textOfResponse(await response.json()));
}
