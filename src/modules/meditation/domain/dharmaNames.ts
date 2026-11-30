// Vietnamese that is data, not text to translate: the letters a Dharma name is made of, the words it may
// not hold and the names it may not take. Exempt in src/i18n.test.ts, like the timetable's and money's words.

/**
 * A Dharma name of one's own: "Thích" and then one to three words of Vietnamese letters, each with a capital.
 * The same rules as the database (0095, `private.dharma_name_problem`); the server has the last word.
 */
const dharmaLetters = "aàáạảãâầấậẩẫăằắặẳẵbcdđeèéẹẻẽêềếệểễfghiìíịỉĩjklmnoòóọỏõôồốộổỗơờớợởỡpqrstuùúụủũưừứựửữvwxyỳýỵỷỹzAÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴBCDĐEÈÉẸẺẼÊỀẾỆỂỄFGHIÌÍỊỈĨJKLMNOÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠPQRSTUÙÚỤỦŨƯỪỨỰỬỮVWXYỲÝỴỶỸZ";
const dharmaWord = `[${dharmaLetters}]{1,10}`;
/** Every Dharma name starts with it; it is part of the name, the same in every language. */
export const dharmaPrefix = "Thích";
const dharmaShape = new RegExp(`^${dharmaPrefix} ${dharmaWord}( ${dharmaWord}){0,2}$`);
const rudeWords = new Set(["đụ", "địt", "đéo", "lồn", "cặc", "buồi", "đĩ", "điếm", "cứt", "đái", "ỉa", "dâm", "đít", "chó", "lợn", "ngu", "đần", "khốn", "nạn", "fuck", "shit", "sex", "porn", "dick", "vãi", "đm", "dm", "vcl", "vl", "clm", "cc", "dcm", "cmm", "loz", "lol"]);
/** Names a person cannot take: well-known monks, and the Buddha's own. */
const reservedNames = new Set(["Nhất Hạnh", "Quảng Đức", "Thanh Từ", "Minh Tuệ", "Trí Quang", "Huyền Quang", "Trí Tịnh", "Thiện Hoa", "Chân Quang",
  "Pháp Hòa", "Nhật Từ", "Minh Châu", "Thiện Siêu", "Tịnh Khiết", "Đôn Hậu", "Giác Nhiên", "Trí Thủ", "Minh Tâm", "Thiện Tâm",
  "Bảo Nghiêm", "Thông Lạc", "Thiện Nhơn", "Huệ Đăng", "Giác Toàn", "Tuệ Sỹ", "Thiện Thuận", "Trí Siêu", "Tâm Châu", "Thanh Quyết",
  "Minh Thông", "Phước Tiến", "Thiện Duyên", "Nhật Quang", "Tâm Hòa", "Ca", "Ca Mâu Ni", "Ca Mầu Ni"].map(name => name.toLocaleLowerCase("vi")));

/** What the person typed after "Thích" (or with it), as a name: spaces tidied, each word with a capital. */
export function toDharmaName(typed: string): string {
  const rest = typed.normalize("NFC").trim().replace(/\s+/g, " ").replace(/^thích(\s+|$)/iu, "");
  const words = rest.split(" ").filter(Boolean).map(word => word.charAt(0).toLocaleUpperCase("vi") + word.slice(1).toLocaleLowerCase("vi"));
  return words.length ? `${dharmaPrefix} ${words.join(" ")}` : "";
}

/** Why a name cannot be taken, or null: nothing typed, the wrong shape, or a word that is not allowed. */
export function dharmaNameProblem(name: string): "empty" | "shape" | "not allowed" | null {
  if (!name) return "empty";
  if (name.length > 40 || !dharmaShape.test(name)) return "shape";
  const rest = dharmaRest(name).toLocaleLowerCase("vi");
  if (rest.split(" ").some(word => rudeWords.has(word)) || reservedNames.has(rest)) return "not allowed";
  return null;
}

/** A name without its "Thích": what goes into the field. */
export function dharmaRest(name: string): string {
  return name.startsWith(`${dharmaPrefix} `) ? name.slice(dharmaPrefix.length + 1) : name;
}
