import { bareCriterionName, parseRubricCriterionLine, rubricColumns, rubricHeading } from "@/lib/files/rubric-lines";
import { withoutBullet } from "@/lib/files/text-matching";

// Capture source instructions verbatim. The extra candidates are review hints
// only. They must never populate the project's official rubric.
export const INSTRUCTION_HEADING = /^(?:.{0,64}\b(?:must|should)(?:\s+(?:include|contain|cover|address))?|(?:submission |assessment |assignment |report )?requirements?|deliverables?|(?:作业|报告|提交|论文|写作)?要求|任务清单|(?:报告|论文|作业)?(?:应|须|需要|必须)(?:包含|包括)|请完成以下任务)\s*[:：]?\s*$/iu;
export const INSTRUCTION = /^(?:please\s+)?(?:(?:(?:you|students?|your .{1,32}|the .{1,32})\s+)?(?:must|should|are required to|need to)\s+|(?:include|provide|compare|explain|justify|describe|identify|evaluate|discuss|analyse|analyze|cite|demonstrate|submit|attach|use at least|do not|write|recommend|outline|define|summari[sz]e)\s+|(?:submission|format|file type|deliverable)\s*[:：]|(?:请|必须|应当|不得|禁止|至少|包括|需(?:要)?|提交(?:格式|方式)|列出|分析|说明|描述|比较|讨论|解释|阐明|撰写|附上|引用(?:至少|不少于|三|两|\d)))/iu;
const UPLOAD_TIMING = /^(?:upload\s+(?:opens?|date|deadline|closes?)\b|上传(?:截止|时间|日期))/iu;
const METADATA = /^(?:(?:assignment|assessment|title|course|module|deadline|due|submit by|length|word\s*(?:count|limit)|referencing|citation|rubric|criteria|weight|total)\b|submissions?\s+(?:opens?|date|deadline|closes?)|(?:submission\s*[:：]\s*)?\d+[\d.,/-]*\s*(?:words?|\w+\s+\d{4}|年|%|字)|(?:初稿|终稿|提交|作业)?截止|作业(?:名称|题目|标题)|标题|题目|字数|引用(?:格式|规范|要求)|参考文献格式|评分标准|合计|总计)/iu;
// Word list numbering can be formatting rather than text. These verbs are
// also common in prose, so only use them under an explicit instruction heading.
const LIST_ACTION = /^(?:(?:upload|draw|propose|create|construct|design|reflect|show|calculate|present|write|list|map|build|state|select|assess|give|outline|develop|illustrate|make)\b|上传|绘制|画出|绘出|提出|设计|展示|概述|阐述|标注|写出|列举|选择|找出|运用|反思|评估|计算|制定|给出|构建|提供|总结|结合)/iu;
// Part labels often contain a colon, so they are not bare criterion names.
// Require an explicit list heading and a labelled item with actual content.
const LIST_PART = /^(?:(?:part|task|deliverable)\s+(?:[a-z]|\d{1,2})|第\s*[一二三四五六七八九十\d０-９]{1,2}\s*部分|(?:任务|交付物)\s*[一二三四五六七八九十\d０-９]{1,2})\s*[:：]\s*\S/iu;
const OBSERVATIONS = /^(?:case (?:pack|data|facts)|observations?|staff observations|background|案例数据|案例背景|观察记录)\s*[:：]?$/iu;
// A rubric can end without a new heading. Only unambiguous directions can
// follow it implicitly, never arbitrary labels, descriptors or percentages.
const SUBMISSION_DIRECTION = /^(?:(?:please\s+)?(?:(?:(?:you|students?)\s+)?(?:must|are required to|need to)|attach|submit|cite|include|provide|do not|use at least)\s+\S|(?:必须|请|不得|禁止|应当|附上|引用至少|至少引用|提交格式|提交方式)\S)/iu;

interface SourceLine {
  raw: string;
  trimmed: string;
  startOffset: number;
  endOffset: number;
}

// Keep semicolons in prose. Only a second labelled item starts a new check.
function labelledParts<T extends SourceLine>(line: T) {
  const parts: T[] = [];
  let start = 0;
  function append(end: number) {
    const raw = line.raw.slice(start, end);
    parts.push({ ...line, raw, trimmed: raw.trim(), startOffset: line.startOffset + start, endOffset: line.startOffset + end });
  }
  for (const match of line.raw.matchAll(/[;；]/gu)) {
    if (!LIST_PART.test(line.raw.slice(match.index + 1).trimStart())) continue;
    append(match.index);
    start = match.index + 1;
  }
  append(line.raw.length);
  return parts;
}

export function instructionLines<T extends SourceLine>(
  lines: T[],
  fileStarts: Set<number>,
  rubricRanges: { startOffset: number; endOffset: number }[],
  rubricHeadingPattern: RegExp,
) {
  const instructions: T[] = [];
  const candidates: { line: T; name: string; weight: number | null }[] = [];
  const files: T[][] = [];
  for (const line of lines) {
    if (!files.length || fileStarts.has(line.startOffset)) files.push([]);
    files[files.length - 1].push(line);
  }

  for (const file of files) {
    let inList = false;
    let section: "body" | "observations" | "rubric" | "afterRubric" = "body";
    const lastRow = rubricRanges.findLast((row) =>
      row.startOffset >= file[0].startOffset && row.startOffset < file[file.length - 1].endOffset);
    const content = file.filter(({ trimmed }) => trimmed && !METADATA.test(trimmed) && !UPLOAD_TIMING.test(trimmed));
    // A short list with no headings can be intentional. Avoid promoting prose
    // from a longer document, including case-study observations, into this list.
    const plainList = content.every(({ trimmed }) =>
      trimmed.length <= 120 && !/[:：]/u.test(trimmed) &&
      (withoutBullet(trimmed) !== trimmed || !!bareCriterionName(trimmed)));
    for (const [index, line] of file.entries()) {
      const value = line.trimmed;
      if (!value) continue;
      if (value.length > 500) {
        inList = false;
        continue;
      }
      const heading = rubricHeading(value);
      if (INSTRUCTION_HEADING.test(heading)) {
        inList = true;
        section = "body";
        continue;
      }
      const observations = OBSERVATIONS.test(heading);
      if (observations || rubricHeadingPattern.test(heading) || rubricColumns(heading)) {
        inList = false;
        section = observations ? "observations" : "rubric";
        continue;
      }
      const row = rubricRanges.find((item) => item.startOffset < line.endOffset && item.endOffset > line.startOffset);
      if (row) {
        if (section === "rubric" && row === lastRow) section = "afterRubric";
        continue;
      }
      const name = withoutBullet(value);
      // An upload date can sit between the heading and the deliverables.
      if (UPLOAD_TIMING.test(name)) continue;
      const listed = name !== value;
      if (!name || METADATA.test(name) || /[:：]$/u.test(name) || /^(?:分析结果显示|数据显示|统计表明)/u.test(name)) {
        inList = false;
        continue;
      }
      const parsed = parseRubricCriterionLine(value);
      if (section === "body" && parsed?.weight != null) {
        candidates.push({ line, ...parsed });
      } else if (inList && LIST_PART.test(name)) {
        instructions.push(...labelledParts(line));
      } else if ((inList && (listed || LIST_ACTION.test(name) || bareCriterionName(name) ||
                  file[index - 1]?.endOffset === line.startOffset)) ||
                 (section === "body" && INSTRUCTION.test(name)) ||
                 (section === "afterRubric" && parsed?.weight == null && SUBMISSION_DIRECTION.test(name))) {
        instructions.push(line);
      } else if (section === "body" && (listed || plainList) && !/[%％]/u.test(value)) {
        candidates.push({ line, name, weight: null });
      } else {
        inList = false;
      }
      if (instructions.length + candidates.length > 50) return { instructions, candidates };
    }
  }
  return { instructions, candidates };
}
