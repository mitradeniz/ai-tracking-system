/**
 * What a chat's words say about the person: that it waits for them (a test only they can do, their
 * approval or decision), or that the person hands the conversation back to the manager. Turkish
 * and English, as the chats write.
 */

import { partsAtMarks } from "./text.ts";

/** Its parts that stand on their own: sentences and clauses, without code. */
function clauses(text: string): string[] {
  const words = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " x ")
    .replace(/[*_]/g, "");
  return partsAtMarks(words)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** Saying that nothing is needed from the person (now). */
const NOTHING = /gerekmiyor|gerek yok|ihtiyaç yok|beklemiyorum|şimdi değil|nothing (?:is )?needed|no action|not needed|nothing (?:to do )?from you|don'?t need (?:anything|you)/i;

/** What happens by a decision the person already made: "kişinin kararıyla", "sahibin onayıyla". */
const DECIDED = /(?:kişinin|sahibin|kullanıcının|senin|sizin)\s+(?:karar|onay)\p{L}*?(?:yla|yle)(?=\s|$)|\bby the (?:person|owner|user)'?s (?:decision|approval)\b/giu;

const WAITS: RegExp[] = [
  // "kişinin KT3 testini bekliyorum", "senin gerçek girişinle denemeni bekliyorum"
  /(?:^|\s)(?:kişinin|sahibin|kullanıcının|senin|sizin)\s.{0,160}?(?:bekliyorum|bekleniyor|bekliyor)(?:\s|$)/iu,
  // "senden yalnızca bir test lazım", "sizden bir karar bekliyorum"
  /(?:^|\s)(?:senden|sizden)\s.{0,160}?(?:bekliyorum|istiyorum|gerekiyor|gerekli|lazım|rica ediyorum)(?:\s|$)/iu,
  /(?:^|\s)(?:sana|size)\s(?:.{0,40}\s)?ihtiyacım var(?:\s|$)/iu,
  // "denemeni bekliyorum", "onaylamanızı istiyorum". One letter before it is enough: more of them would be read anew from each.
  /\p{L}m[ae]n[ıi](?:z[ıi])?\s+(?:bekliyorum|istiyorum|rica ediyorum)(?:\s|$)/iu,
  // "onayınızı bekliyorum", "onaylarınız kaldı", "kararınız gerekiyor"
  /(?:^|\s)(?:onay|karar)(?:lar)?ı(?:n|nız)ı?\s(?:.{0,80}\s)?(?:bekliyorum|bekleniyor|bekliyor|gerekiyor|lazım|kaldı)(?:\s|$)/iu,
  // "birleştirme kuralı için karar bekleniyor", "kararı hâlâ açık"
  /(?:^|\s)kararı?\s(?:hâlâ\s|henüz\s)?(?:bekleniyor|açık)(?:\s|$)/iu,
  /\bwait(?:ing)? for (?:you|your|the (?:person|owner|user))\b/i,
  /\bneed (?:you|your)\b/i,
  /\byour (?:approval|decision|answer|input|go-ahead|confirmation|test)\b.{0,40}\b(?:needed|required|pending)\b/i,
  /^please (?:test|try|confirm|approve|check|sign in|log in|review)\b/i,
];

/**
 * Whether a chat's words say it waits for the person: a test only they can do, their approval, their
 * decision ("kişinin KT3 testini bekliyorum", "Senden yalnız bir karar bekliyorum", "waiting for your
 * approval"). Saying nothing is needed now, or what the person already decided, does not count.
 */
export function waitsForPerson(text: string | null | undefined): boolean {
  for (const raw of clauses(text ?? "")) {
    if (NOTHING.test(raw)) continue;
    const clause = raw.replace(DECIDED, " ");
    if (/\bzaman[ıi]\s+bekliyorum/i.test(clause)) continue;
    if (WAITS.some((re) => re.test(clause))) return true;
  }
  return false;
}

/**
 * Whether the person hands the conversation back to the manager in what they wrote to a chat:
 * "yöneticiye raporla", "yöneticiyle devam et", "yöneticiye bırak", "report to the manager".
 */
export function handsToManager(text: string | null | undefined): boolean {
  const t = (text ?? "").toLowerCase();
  return (
    /yönetici(?:ye|yle|ile|ye de)\s+(?:\p{L}+\s+){0,2}(?:devam|bırak|rapor|ver|geç|devret|döndür|aktar)/u.test(t) ||
    /\b(?:report|hand (?:it |this )?(?:back |over )?|give (?:it |this )?back|leave (?:it|this)) to the manager\b/.test(t) ||
    /\b(?:continue|go on) with the manager\b/.test(t)
  );
}

/** Small words around a status question: "peki", "acaba", "şu an", "hey". */
const AROUND = "(?:peki|acaba|şimdi|şuan|şu an|hocam|abi|selam|merhaba|hey|so|and|now|then|currently)";
/** What a status question may be about: "#1044", "CI", "PR'lar", "testler", "staging". */
const ABOUT =
  "(?:#?\\d+|ve|and|the|ci|pr|prı|prlar|prler|prs|test|testler|tests|iş|işler|görev|task|birleştirme|merge|staging|deploy|dağıtım|kurulum|yükleme|build|derleme|sürüm|koşu|run|bu|o|son|this|it)";
const STATUS = [
  // Turkish
  "ne durumda(?:yız|yiz|sın|sin|sınız|siniz|lar|ler)?",
  "durum(?:u|un|unuz)?(?: ne| nedir| nasıl)?",
  "son durum(?: ne| nedir| nasıl)?",
  "(?:ne|hangi) aşamada(?:yız|yiz|sın|sin|sınız|siniz)?",
  "ne(?:re)?de kaldı(?:n|k|nız)",
  "nerdesin|neredesin|nerdeyiz|neredeyiz",
  "bitti m[iı]|bitirdin m[iı]|tamamlandı m[ıi]|hazır m[ıi]",
  "ne oldu|ne yapıyorsun|ne alemde(?:sin)?|naber|nasıl gidiyor",
  "gelişme var m[ıi]|haber var m[ıi]|yeni (?:bir şey|bişey) var m[ıi]",
  "ilerleme (?:ne|nasıl)",
  // English
  "status(?: update)?|whats the status|what is the status",
  "where are (?:we|you)(?: at)?|hows it going|how is it going|how are things",
  "any updates?|updates?|progress|are you done|is it done|done yet",
].join("|");
const ASKS_STATUS = new RegExp(`^(?:(?:${AROUND}|${ABOUT}) ){0,4}(?:${STATUS})(?: (?:${AROUND}|${ABOUT})){0,3}$`, "u");

/**
 * Whether what the person wrote to a chat only asks how it goes: "ne durumda?", "durum ne",
 * "bitti mi", "CI ne durumda", "bitti mi bu task", "status?". The whole message, and a short one: anything that also
 * tells the chat what to do ("ne durumda, birleştir") is not.
 */
export function asksStatus(text: string | null | undefined): boolean {
  const t = (text ?? "")
    .replace(/İ/g, "i")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[?!.,;:…"“”()[\]{}*_~-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t || t.split(" ").length > 7) return false;
  return ASKS_STATUS.test(t);
}

/**
 * Words about what only the person has or gives: a permission, full access, trust in a folder, an account, a sign-in, a
 * secret. ("account page" and "hesaplayayım" are about something else.) What asks for such a thing with the app's own mark
 * for it (a permission, a sign-in) is theirs without these words.
 */
const PERSONS: RegExp[] = [
  // A sign-in ("login page" is a page like any other).
  /\b(?:log|sign)(?:ged|ging|ing|ned|s)?(?:[- ]?| (?:me|you|us|it) )(?:in|on)(?:to)?\b(?![- ](?:page|form|button|screen|field|flow|link|menu)s?\b)/u,
  /\bauth(?:enticat|ori[sz])\w*/u,
  /(?:^|[^\p{L}])giriş\p{L}*(?! (?:sayfa|ekran|form|buton|düğme|menü)) (?:[^.?!]{0,25} )?(?:yap|gerek|lazım|bilgi|kod)|oturum\p{L}* (?:[^.?!]{0,15} )?aç|kimlik (?:bilgi|doğrula)/u,
  // An account.
  /\baccounts?\b(?! (?:page|form|table|model|menu|screen|list|button)s?\b)/u,
  /(?:^|[^\p{L}])hesa(?:p(?!la[cdmnsşty])|b(?!a kat))(?!\p{L}* (?:sayfa|ekran|tablo|menü|liste|form))/u,
  // A secret, or a code that somebody was sent ("design tokens" are none).
  /\b(?:pass(?:word|phrase|code|key)s?|credentials?|2fa|mfa|otp|two[- ]factor|one[- ]time (?:code|pass\w*)|(?:verification|security|recovery|setup) codes?|(?:api|access|secret|private|license)[- _]?keys?|(?:access|auth|bearer|personal|github|npm) tokens?|secrets)\b/u,
  /(?<!\b(?:design|css|colou?r|theme|spacing)[- ])\btoken(?!s|i[sz]|\.\w)/u,
  /\bdigit code\b|\bcode (?:from|sent|that was sent|you (?:got|get|received))\b|\benter (?:the|your|a|that) code\b/u,
  /şifre|parola|(?:doğrulama|güvenlik|kurtarma|onay) kodu|(?:sms|posta|telefon|gelen|gönderilen|haneli)\p{L}*(?: [^.?!]{0,15})? kod|tek kullanımlık|iki (?:adımlı|aşamalı|faktörlü)|(?:api|erişim|gizli|özel|lisans) (?:anahtar|belirtec)/u,
  // A right: a permission, access, a folder to trust.
  /\bpermissions?\b|\b(?:allow|permit) (?:me|us|it|this|that|the (?:chat|command|tool|agent))\b|\bsudo\b|\b(?:admin(?:istrator)?|root) (?:rights?|users?)\b/u,
  /\baccess (?:to|rights?|levels?)\b|\b(?:full|write|read|admin|root|network|internet|disk|grant|give|need|request|without)\b[^.?!]{0,25}\baccess\b/u,
  /\btrust\w*\b[^.?!]{0,40}\b(?:folder|directory|workspace|repository|project)\b|\b(?:folder|directory|workspace|repository|project)\b[^.?!]{0,40}\btrust/u,
  /(?:^|[^\p{L}])(?:izin|izn|yetki)|erişim\p{L}* (?:[^.?!]{0,15} )?(?:ver|gerek|lazım|iste|aç|yok)|tam erişim|(?:klasör|dizin|proje|depo)\p{L}* (?:[^.?!]{0,20} )?güven(?!li)/u,
];

/**
 * Whether a question is about something only the person gives: a permission, full access, a folder to trust, an account, a
 * sign-in or a secret. Rather once too often: the person then answers a question that a manager could have answered.
 */
export function onlyPersonGives(text: string | null | undefined): boolean {
  const t = (text ?? "").replace(/İ/g, "i").toLowerCase().replace(/\s+/g, " ");
  return PERSONS.some((re) => re.test(t));
}
