import { withoutBullet } from "@/lib/files/text-matching";
import { INSTRUCTION, INSTRUCTION_HEADING } from "@/lib/files/requirements";
import { NON_MARK_PERCENTAGE, parsePointCriterionLine, parseRubricCriterionLine, rubricHeading } from "@/lib/files/rubric-lines";

export interface TextLine {
  raw: string;
  trimmed: string;
  startOffset: number;
  endOffset: number;
}

// Keep offsets in the original normalised text. A synthetic newline would move
// every later excerpt and could even give it the wrong file or page number.
function section(line: TextLine, from: number, to = line.raw.length): TextLine {
  const raw = line.raw.slice(from, to);
  return { raw, trimmed: raw.trim(), startOffset: line.startOffset + from, endOffset: line.startOffset + to };
}

function split(line: TextLine, separator: RegExp, accepts?: (next: string) => boolean) {
  const parts: TextLine[] = [];
  let start = 0;
  for (const match of line.raw.matchAll(separator)) {
    const end = match.index + match[0].length;
    if (accepts && !accepts(line.raw.slice(end))) continue;
    const part = section(line, start, match.index);
    if (part.trimmed) parts.push(part);
    start = end;
  }
  if (!start) return [line];
  const tail = section(line, start);
  if (tail.trimmed) parts.push(tail);
  return parts;
}

const FIELD_BREAK = /[|;；。](?=\s*(?:\*\*)?(?:due(?: date)?|deadline|word (?:limit|count)|length|citation style|referencing|requirements?|(?:(?:marking|assessment|grading) )?(?:rubric|criteria)|(?:提交|作业)?截止(?:日期|时间)?|字数(?:要求|上限)?|引用格式|参考文献格式|评分(?:标准|细则)|作业要求)\s*[:：])/giu;
const LIST_BREAK = /[;；]|(?<=[.。!?！？])\s*(?=(?:[\d０-９]{1,2}[.．)）、](?![\d０-９])|[(（][a-z\d][)）]))/giu;
const SENTENCE_BREAK = /(?<=[.!?])\s+|(?<=[。！？])\s*/gu;

function separateItems(line: TextLine, rubric: RegExp) {
  const prefix = line.raw.match(/^\s*[^:：]{1,80}[:：](?=\s*\S)/u);
  if (prefix) {
    const heading = section(line, 0, prefix[0].length);
    const rest = section(line, prefix[0].length);
    if (INSTRUCTION_HEADING.test(heading.trimmed)) return [heading, ...split(rest, LIST_BREAK)];
    if (rubric.test(rubricHeading(heading.trimmed))) {
      const end = line.raw.search(/[.。]\s*$/u);
      const body = end < 0 ? rest : section(line, prefix[0].length, end);
      const rows = split(body, /[;；]|(?<=[%％)）])[,，、]/gu);
      const graded = rows.filter((row) => !NON_MARK_PERCENTAGE.test(row.trimmed));
      if (graded.length && graded.every((row) =>
        parseRubricCriterionLine(row.trimmed)?.weight != null || parsePointCriterionLine(row.trimmed))) {
        return [heading, ...rows];
      }
      return [line];
    }
  }
  // Keep the number and its instruction together. Treating "2." as its own
  // sentence would end the requirements section before "2. Explain ...".
  if (withoutBullet(line.trimmed) !== line.trimmed) return [line];
  return split(line, SENTENCE_BREAK, (next) => INSTRUCTION.test(next));
}

/** Expand short labelled fields and explicit lists, never a free-form long document. */
export function structuredLines(lines: TextLine[], rubric: RegExp) {
  const result: TextLine[] = [];
  for (const line of lines) {
    if (line.raw.length > 500 || result.length >= lines.length + 1_000) {
      result.push(line);
      continue;
    }
    for (const field of split(line, FIELD_BREAK)) result.push(...separateItems(field, rubric));
  }
  return result;
}
