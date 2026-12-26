// Only match in the folded copy. One input code unit maps to one output unit,
// so saved evidence can always be sliced out of the original text.
export function normalizeNumbers(value: string) {
  return value.replace(/[０-９]/gu, (digit) => String(digit.charCodeAt(0) - 0xff10))
    .replace(/(?<=\d)，(?=\d)/gu, ",").replace(/(?<=\d)．(?=\d)/gu, ".")
    .replace(/(?<=\d)／(?=\d)/gu, "/");
}

// Only ignore narrow gaps *between* Han characters, never column tabs or
// newlines. Neither the raw OCR text nor the stored source offsets are edited.
const HAN_GAP = /(?<=\p{Script=Han})\p{Zs}{1,3}(?=\p{Script=Han})/gu;

export function compactHan(value: string) {
  return value.replace(HAN_GAP, "");
}

/** Project a match in a short OCR label back onto the actual input. */
export function fieldText(original: string, ocr: boolean) {
  const gaps: { start: number; length: number }[] = [];
  const text = ocr && original.length <= 500
    ? original.replace(HAN_GAP, (gap, start: number) => {
        gaps.push({ start, length: gap.length });
        return "";
      })
    : original;
  function offset(index: number) {
    for (const gap of gaps) {
      if (index < gap.start) break;
      index += gap.length;
    }
    return index;
  }
  return {
    text,
    originalRange(start: number, end: number) {
      const from = offset(start);
      const to = offset(end - 1) + 1;
      return { start: from, end: to, raw: original.slice(from, to) };
    },
  };
}

const LIST = /^(?:[-*]\s+(?:\[[ xX]\]\s+)?|[•●▪]\s*|[(（](?:\d{1,2}|[a-zA-Z]|[一二三四五六七八九十]+)[)）]\s*|(?:[\d０-９]{1,2}|[一二三四五六七八九十]+)[.．、)）](?![\d０-９])\s*)/u;

export function withoutBullet(value: string) {
  return value.replace(LIST, "").trim();
}
