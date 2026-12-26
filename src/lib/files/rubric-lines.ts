import { compactHan, normalizeNumbers, withoutBullet } from "@/lib/files/text-matching";
import type { UploadedRubricCriterion } from "@/lib/files/parse-assignment-files";

const PERCENT = /^\(?\d{1,3}(?:\.\d+)?\s*[%％]\)?$/u;
const FORM_FIELD = /^(?:submit by\b|this criterion\b|(?:assignment|assessment|submission)\s*[:：]|(?:word\s*(?:limit|count)|due|deadline|feedback|late penalty|total)\b|(?:weight(?:ing)?s?|marks?|criterion|criteria|rubric)$|合计|总分|总计|字数|截止|评分标准|评分项|分数|权重|分值)/iu;

export const NON_MARK_PERCENTAGE = /\b(?:penalt(?:y|ies)|deduct(?:ion|ed)?|(?:plagiarism|similarity)(?=\s*(?:rate|index|score|threshold|limit|below|under|less|must|[:<≤])))\b|查重率|重复率|相似度|迟交扣|逾期扣|扣分|扣除/iu;

export function cleanHeading(value: string) {
  return value.replace(/^#{1,6}\s+/, "").replace(/^\|\s*|\s*\|$/g, "").replace(/^\*\*|\*\*$/g, "").trim();
}

/** OCR may insert spaces between Han characters. Fold only for heading detection. */
export function rubricHeading(value: string) {
  return compactHan(cleanHeading(value));
}

export function hasWeightHeader(heading: string) {
  return /^(?:评分项(?:目)?|项目)(?:权重|比重)(?:\s*[（(][%％][）)])?(?:[\s"”|，,]*(?:核对重点|描述|说明|备注))?$/u.test(heading) ||
    /^(?:(?:marking|assessment)\s+)?(?:criterion|criteria)\s+weight(?:ing)?(?:\s*\(%\))?(?:\s+(?:description|descriptor|expectations?))?$/iu.test(heading);
}

/** A PDF or OCR reader can flatten a table to spaces. Only use these
 * patterns on the same page as an explicit weight column. Require wider
 * column gaps for multi-word labels to keep prose out of the rubric. */
export function flattenedTableCriterion(value: string) {
  const row = compactHan(normalizeNumbers(value));
  if (NON_MARK_PERCENTAGE.test(row)) return null;
  const match = row.match(/^([\p{Script=Han}]{2,24})\s+(\d{1,3}(?:\.\d+)?\s*[%％])[\s，,]+([^％%]+)$/u)
    ?? row.match(/^([\p{L}][\p{L}\p{M} '&/-]{1,80}?)\s{2,}(\d{1,3}(?:\.\d+)?\s*[%％])\s{2,}([^％%]+)$/u);
  if (!match || /^(?:的|或|以上|以下|至|到|(?:of|or|to)\b)/iu.test(match[3].trim())) return null;
  const name = bareCriterionName(match[1].trim());
  return name ? parseRubricCriterionLine(name + " " + match[2]) : null;
}

export function isWeightCell(value: string) {
  return PERCENT.test(normalizeNumbers(value).replaceAll("（", "(").replaceAll("）", ")"));
}

function tableCells(value: string, separator: string, leadingPipe: boolean) {
  // A leading pipe in a borderless table separates an empty first cell.
  let row = separator === "|" ? value.trim().replace(/\|$/u, "") : value;
  if (leadingPipe) row = row.replace(/^\|/u, "");
  return row.split(separator).map((cell) => cell.trim().replaceAll("**", ""));
}

/** Only a labelled table can disambiguate weights from percentages in other columns. */
export function rubricColumns(value: string) {
  const separator = value.includes("\t") ? "\t" : "|";
  if (!value.includes(separator)) return null;
  const header = compactHan(value).replace(/^\s*#{1,6}\s+/u, "");
  const leadingPipe = separator === "|" && header.trimStart().startsWith("|");
  const cells = tableCells(header, separator, leadingPipe);
  const names = cells.flatMap((cell, index) =>
    /^(?:(?:(?:assessment|marking)\s+)?(?:criterion|criteria)|评分项(?:目)?|评分标准|评估项目)$/iu.test(cell) ? [index] : []);
  if (!names.length) return null;
  const weights = cells.flatMap((cell, index) =>
    /^(?:weight(?:ing)?|权重|比重)(?:\s*[（(][%％][）)])?$/iu.test(cell) ? [index] : []);
  if (!weights.length) return null;
  return {
    separator, leadingPipe, width: cells.length,
    nameIndex: names.length === 1 ? names[0] : null,
    weightIndex: weights.length === 1 ? weights[0] : null,
  };
}

export function tableCriterion(value: string, columns: NonNullable<ReturnType<typeof rubricColumns>>) {
  // Keep empty cells in position. Never borrow a percentage from the description
  // if the weight is absent, ambiguous or outside the expected table shape.
  const cells = tableCells(value, columns.separator, columns.leadingPipe);
  if (cells.length === columns.width + 1 && /^\d{1,2}[.)]?$/u.test(cells[0])) cells.shift();
  if (columns.nameIndex === null || cells.length > columns.width) return null;
  const name = bareCriterionName(cells[columns.nameIndex] ?? "");
  if (!name || /^(?:优秀|良好|及格|不及格|中等|满分)$/u.test(name)) return null;
  const cell = columns.weightIndex !== null ? cells[columns.weightIndex] : undefined;
  if (cell && isWeightCell(cell)) return { name, weight: parseExplicitWeight(normalizeNumbers(cell)) };
  const points = cell ? parsePointCriterionLine(name + " " + cell) : null;
  return points?.name === name ? points : { name, weight: null };
}

/** Only apply bare-name recognition to a field explicitly supplied as a rubric. */
export function bareCriterionName(value: string) {
  if (value.length > 110 || /[|%\t％。！？?!.;；:：]$/u.test(value)) return null;
  const label = withoutBullet(value);
  if (!label || NON_MARK_PERCENTAGE.test(label) || FORM_FIELD.test(label) || /[|%\t％:：。;；]/u.test(label) ||
      !/\p{L}/u.test(label) || label.split(/\s+/u).length > 10 ||
      /(?:\d+\s*(?:分|points?|marks?)|(?:you|students?)\s+(?:should|must)|^\d+\s*$)/iu.test(label)) return null;
  return cleanCriterionName(label);
}

/** Inside a rubric only. A score out of 50 or 100 is never a percentage. */
export function parsePointCriterionLine(value: string) {
  if (value.length > 180 || /[%％]/u.test(value) || NON_MARK_PERCENTAGE.test(value)) return null;
  const row = normalizeNumbers(withoutBullet(cleanHeading(value)));
  const suffix = row.match(/(\d{1,3}(?:\.\d{1,2})?\s*(?:分|marks?|points?|pts?\.?))\s*[)）]?$/iu);
  if (!suffix || suffix.index === undefined) return null;
  const prefix = row.slice(0, suffix.index);
  if (/[\d.]$|\d\s*(?:[-–—~至到]|to)\s*$/iu.test(prefix)) return null;
  const name = bareCriterionName(prefix.replace(/[\s|:：–—(（-]+$/u, ""));
  if (!name || /^(?:优秀|良好|及格|合格|不及格|中等|满分|最高|得分|扣分|迟交|(?:grade|score|up to|maximum|minimum|out of|late)\b)/iu.test(name)) return null;
  return { name, weight: null, pointLabel: suffix[1] };
}

export function parseRubricCriterionLine(
  value: string,
): Pick<UploadedRubricCriterion, "name" | "weight"> | null {
  if (!value || value.length > 500 || NON_MARK_PERCENTAGE.test(value)) {
    return null;
  }

  const listed = withoutBullet(value) !== value;
  value = normalizeNumbers(withoutBullet(value)).replaceAll("％", "%").replaceAll("：", ":")
    .replaceAll("（", "(").replaceAll("）", ")").replaceAll("**", "");
  if ((value.match(/%/gu)?.length ?? 0) > 1 || /[±~]|\d{4,}(?:\.\d+)?\s*%/u.test(value)) return null;
  // Grade bands and factual percentages (e.g. "60% of orders") are not weights.
  if (/\d\s*(?:[-–—至到]|to)\s*\d{1,3}(?:\.\d+)?\s*%/iu.test(value) ||
      /%\)?\s*(?:of\b|的)/iu.test(value) ||
      /\b(?:rose|fell|increased|decreased|grew|were|was|must|should|by)\s+.*%|(?:上升|下降|占比|至少|不超过|提高|增加|降低).*%/iu.test(value)) return null;
  const cells = value
    .split(/\s*(?:\||\t)\s*/)
    .map((cell) => cell.trim())
    .filter(Boolean);
  if (cells.length > 1) {
    if (cells.length > 2 && /^\d{1,2}[.)]?$/u.test(cells[0])) cells.shift();
    const weightIndex = cells.findIndex(isWeightCell);
    if (weightIndex >= 0) {
      const weight = parseExplicitWeight(cells[weightIndex]);
      const possibleName = cells[weightIndex === 0 ? 1 : 0];
      const name = cleanCriterionName(possibleName);
      if (name && weight !== null) {
        return { name, weight };
      }
    }
    return null;
  }

  const prefixWeight = value.match(
    /^(?:[-*•]\s*)?\(?(\d{1,3}(?:\.\d+)?)\s*%\)?\s*(?:[-–—:|]\s*)?(.{2,100})$/,
  );
  if (prefixWeight) {
    const name = cleanCriterionName(prefixWeight[2]);
    const weight = parseExplicitWeight(prefixWeight[1]);
    if (name && weight !== null) {
      return { name, weight };
    }
  }

  const suffixWeight = value.match(
    /^(?:[-*•]\s*)?(.{2,100}?)\s*(?:[-–—:|]\s*)?\(?(\d{1,3}(?:\.\d+)?)\s*%\)?$/,
  );
  if (suffixWeight) {
    const name = cleanCriterionName(suffixWeight[1]);
    const weight = parseExplicitWeight(suffixWeight[2]);
    if (name && weight !== null) {
      return { name, weight };
    }
  }

  const unweighted = value.match(/^(?:criterion|评分项)\s*[:\-–—]\s*(.{2,100})$/iu);
  if (!value.includes("%") && (listed || unweighted)) {
    const name = bareCriterionName(unweighted?.[1] ?? value);
    if (name) return { name, weight: null };
  }

  return null;
}

function parseExplicitWeight(value: string): number | null {
  const match = value.match(/\d{1,3}(?:\.\d+)?/);
  if (!match) {
    return null;
  }
  const weight = Number.parseFloat(match[0]);
  return weight >= 0 && weight <= 100 ? weight : null;
}

function cleanCriterionName(value: string): string | null {
  const name = value
    .replace(/^[-*•\s]+/, "")
    .replace(/[\s:|\-–—]+$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (
    name.length < 2 ||
    (name.length < 3 && !/\p{Script=Han}/u.test(name)) ||
    name.length > 100 ||
    !/\p{L}/u.test(name) ||
    FORM_FIELD.test(name) ||
    /^(?:descriptor|high distinction|distinction|credit|pass|fail)$/i.test(
      name,
    )
  ) {
    return null;
  }
  return name;
}
