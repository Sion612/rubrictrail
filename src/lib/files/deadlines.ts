import { dateOnlySchema } from "@/lib/domain";
import { compactHan, fieldText, normalizeNumbers } from "@/lib/files/text-matching";

export function normalizeDateForInput(value: string | null): string {
  if (!value) return "";
  const trimmed = normalizeNumbers(value.trim())
    .replace(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?$/, "$1-$2-$3")
    .replace(/([a-z])\./gi, "$1")
    .replace(/,\s*/g, " ");
  const iso = trimmed.match(/^(\d{4})([./-])(\d{1,2})\2(\d{1,2})$/);
  if (iso) {
    const normalized = `${iso[1]}-${iso[3].padStart(2, "0")}-${iso[4].padStart(2, "0")}`;
    return dateOnlySchema.safeParse(normalized).success ? normalized : "";
  }
  const numeric = trimmed.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/);
  if (numeric) {
    // Never decide a day/month order using the browser locale.
    const first = Number(numeric[1]);
    const second = Number(numeric[3]);
    if ((first > 12) === (second > 12)) return "";
    const [day, month] = first > 12 ? [first, second] : [second, first];
    return normalizeDateForInput([numeric[4], month, day].join("-"));
  }

  const months: Record<string, number> = {
    jan: 1,
    january: 1,
    feb: 2,
    february: 2,
    mar: 3,
    march: 3,
    apr: 4,
    april: 4,
    may: 5,
    jun: 6,
    june: 6,
    jul: 7,
    july: 7,
    aug: 8,
    august: 8,
    sep: 9,
    sept: 9,
    september: 9,
    oct: 10,
    october: 10,
    nov: 11,
    november: 11,
    dec: 12,
    december: 12,
  };
  const dayFirst = trimmed.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})$/i);
  const monthFirst = trimmed.match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i);
  const match = dayFirst
    ? { day: dayFirst[1], month: months[dayFirst[2].toLowerCase()], year: dayFirst[3] }
    : monthFirst
      ? { day: monthFirst[2], month: months[monthFirst[1].toLowerCase()], year: monthFirst[3] }
      : null;
  if (!match?.month) return "";
  const normalized = `${match.year}-${String(match.month).padStart(2, "0")}-${match.day.padStart(2, "0")}`;
  return dateOnlySchema.safeParse(normalized).success ? normalized : "";
}

// Keep matching and control normalization together. A course date is a calendar
// day in the original document, never an instant to convert in the browser.
const MONTH = String.raw`(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?`;
const DAY = String.raw`\d{1,2}(?:st|nd|rd|th)?`;
const DATE_PATTERN = new RegExp([
  String.raw`(?<!\d)\d{4}[./-]\d{1,2}[./-]\d{1,2}(?!\d)`,
  String.raw`(?<!\d)\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}(?!\d)\s*[日号]?`,
  String.raw`\b(?:${DAY}\s+${MONTH}|${MONTH}\s+${DAY})(?:,\s*|\s+)\d{4}\b`,
  String.raw`(?<!\d)\d{1,2}[./-]\d{1,2}[./-]\d{2,4}(?!\d)`,
].join("|"), "giu");

const DOCUMENT = String.raw`submit(?:ted)?\s+(?:(?:(?:the|your|this|an?)\s+)?(?:final\s+|draft\s+)?(?:[\d,]{1,9}[- ]word\s+)?(?:report|work|paper|essay|assignment|project|version|draft)\s+)?`;
const PLATFORM = String.raw`(?:(?:on|via|through|to)\s+(?:the\s+)?(?:moodle|canvas|blackboard|turnitin|(?:course |submission )?portal)\s+)?`;
const SUBMIT_BY = DOCUMENT + PLATFORM + String.raw`(?:by|before|on or before|no later than)`;
const DEADLINE_LABEL = new RegExp(
  String.raw`\b(?:due\b(?!\s+to\b)|deadline\b|${SUBMIT_BY}|hand[- ]in\s+(?:by|date)|submission\s+(?:date|by|time)|submissions?\s*[:–—-])|截止|最(?:迟|晚)(?:于|提交|上交)|交稿日期|提交(?:期限|日期)`,
  "iu",
);
const OPENING_LABEL = /\b(?:opens?|opened|available|from|release[ds]?|feedback|published)\b|开放|发布|开始|反馈/iu;
const SINGLE_LABEL = /^(?:(?:final|assignment|submission|assessment)\s+)?(?:deadline|due(?: date)?|submit by|submission date|(?:提交|作业)?截止(?:日期|时间)?)\s*[:：]?\s*$/iu;
const OTHER_DEADLINE = /(?:\b(?:feedback,?|data collection|registration|enrolment|(?:marks?|results?|grades?)\s+(?:are\s+)?(?:due|released|submission)|(?:deadline for |apply for )extensions?)\b,?|反馈|成绩|(?:数据|统计|调查|报名|注册)(?=.{0,6}截止))(?:[^.,;，。；]{0,42})$/iu;
const NON_SUBMISSION_LABEL = /(?:\b(?:opening submission date|deadline (?:to request|for (?:requesting|applying for)) (?:an )?extensions?|extension (?:requests?|applications?)|(?:requests?|applications?) for (?:an? )?extensions?)\b|(?:开放|开始)提交日期|申请延期|延期申请)[^.,;，。；]{0,42}$/iu;
const RANGE = /(?:^|[\s,，;；])(?:or|and|to|until|extended to|moved to|changed to|revised to|[–—/-])$|[,，、]$|(?:延期|推迟|改|调整|延长)?(?:或|至|到|为)$|(?:^|[;；,，]\s*)(?:final|draft|初稿|终稿)\s*[:：]?$/iu;
const DATE_TIME_PREFIX = /^\s*(?:[（(](?:周|星期)[一二三四五六日天][）)]\s*)?(?:(?:上午|下午|晚上|中午|早上|凌晨)?\s*\d{1,2}(?:[:：]\d{2}|点(?:半|\d{1,2}分)?)\s*)?/u;
const BEFORE_SUBMISSION = /^之?前(?:完成)?(?:提交|上交)/u;
const WINDOW_TAG = /^[（(]\s*(opens?|opening|starts?|close[ds]?|closing|开放|开始|截止)(?:\s+([^()（）]+?))?\s*[）)]/iu;
const OPENING_SUFFIX = /^(?:onwards?\b|起(?:开放|开始)?|(?:开放|开始)(?:提交)?)/iu;
// Keep 截止前提交 and 截止（北京时间） attached to this date, but leave
// labels such as 截止日期： for the date that follows.
const CLOSING_SUFFIX = /^截止(?!\s*(?:日期|时间|日|为|于|[:：]|\d))/u;

// A course page can label a submission time without saying whether it is the
// opening or closing time. Keep the line available for manual confirmation.
const HAND_IN_TIME = /^(?:作业)?(?:交作业|上交|提交)时间\s*[:：]/u;

export function isDeadlineTime(value: string) {
  if (value.length > 90) return false;
  return /^(?:(?:time|due time|submission time|时间|截止时间|提交时间)\s*[:：]\s*)?(?:at\s+)?(?:上午|下午|晚上|中午|早上|凌晨)?\s*(?:[01]?\d|2[0-3])(?:[:：][0-5]\d|点(?:半|[0-5]?\d分)?|(?=\s*[ap]\.?m))\s*(?:[ap]\.?m\.?)?\s*(?:[(（]?(?:[a-z]{2,6}(?:[+\-]\d{1,2}(?::\d{2})?)?|北京时间|中国标准时间|伦敦时间)[)）]?)?[.。]?$/iu.test(normalizeNumbers(value));
}

function windowSuffix(value: string) {
  const tag = value.match(WINDOW_TAG);
  if (tag) {
    // A clock may qualify a role, but "(open book)" is unrelated.
    const time = tag[2]?.trim();
    if (time && !isDeadlineTime(time)) return null;
    return { raw: tag[0], opens: !/^(?:clos|截止)/iu.test(tag[1]) };
  }
  const opening = value.match(OPENING_SUFFIX);
  if (opening) return { raw: opening[0], opens: true };
  const closing = value.match(CLOSING_SUFFIX);
  return closing && { raw: closing[0], opens: false };
}

/** Only consider local labels, so an opening date cannot inherit a later deadline. */
export function* deadlineMatches(original: string, previousLine?: string, ocr = false) {
  const field = fieldText(original, ocr);
  const line = normalizeNumbers(field.text);
  const labelledAbove = previousLine !== undefined && SINGLE_LABEL.test(ocr ? compactHan(previousLine) : previousLine);
  const submissionLine = /\bsubmissions?\b/iu.test(line);
  // A damaged OCR label ending in "止时间" can suggest a deadline. Do not
  // silently repair its characters or promote a possible day to a found field.
  const possibleClosing = ocr && !DEADLINE_LABEL.test(line) &&
    /^\p{Script=Han}{1,8}止(?:时间|日期)\s*[:：]?\s*\d/u.test(line);
  const needsConfirmation = (HAND_IN_TIME.test(line) || possibleClosing) && !OPENING_LABEL.test(line);
  if (!needsConfirmation && !labelledAbove && !submissionLine && !DEADLINE_LABEL.test(line) &&
      !/前(?:完成)?(?:提交|上交)/u.test(line)) return;

  let previousEnd = 0;
  let previousWasDue = false;
  for (const match of line.matchAll(DATE_PATTERN)) {
    const before = line.slice(Math.max(previousEnd, match.index - 110), match.index);
    const end = match.index + match[0].length;
    const after = line.slice(end, end + 40);
    // An attached label describes this day, even when two dates share a line.
    // Keep it out of the prefix considered for the next candidate.
    // The clock can also precede the role, as in "9am (opens)".
    const tagStart = after.search(/[（(]/u);
    const suffix = tagStart > 0 && isDeadlineTime(after.slice(0, tagStart).trim())
      ? after.slice(tagStart)
      : after.replace(DATE_TIME_PREFIX, "");
    const annotation = windowSuffix(suffix);
    const label = before.match(DEADLINE_LABEL);
    const explicit = label && !OPENING_LABEL.test(before.slice(label.index));
    const excluded = annotation?.opens || OTHER_DEADLINE.test(before) || NON_SUBMISSION_LABEL.test(before);
    const isDue: boolean = !excluded && Boolean(
      explicit || needsConfirmation ||
      (submissionLine && /\b(?:closes?|until)\b/iu.test(before)) ||
      (!OPENING_LABEL.test(before) && (
        (previousEnd === 0 && labelledAbove) ||
        BEFORE_SUBMISSION.test(suffix) ||
        (annotation && (submissionLine || annotation.raw.includes("截止"))) ||
        (previousWasDue && RANGE.test(before.trim()))
      )),
    );
    if (isDue) {
      const range = field.originalRange(match.index, match.index + match[0].trimEnd().length);
      yield { ...range, needsConfirmation };
    }
    previousEnd = end + (annotation ? after.length - suffix.length + annotation.raw.length : 0);
    previousWasDue = isDue;
  }
}
