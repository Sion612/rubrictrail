import {
  buildUploadedAssignmentSummary,
  type UploadedAssignmentSummary,
  type UploadedSourceEvidence,
} from "@/lib/files/parse-assignment-files";
import { withoutBullet } from "@/lib/files/text-matching";
import type { UploadedProjectDraft } from "@/lib/ui-types";

export interface ReviewItem {
  name: string;
  weight: number | null;
  pointLabel?: string;
  suggested?: boolean;
  evidence: UploadedSourceEvidence | null;
}

export const MAX_REVIEW_ITEMS = 50;

export function checklistFromSummary(summary: UploadedAssignmentSummary, edits?: UploadedProjectDraft) {
  const original = summary.rubric.criteria;
  function linkedPoints(source: UploadedSourceEvidence | null) {
    if (!source) return undefined;
    return original.find(({ evidence }) =>
      evidence.sourceId === source.sourceId && evidence.startOffset === source.startOffset &&
      evidence.endOffset === source.endOffset && evidence.excerpt === source.excerpt,
    )?.pointLabel;
  }
  const criteria: ReviewItem[] = edits
    ? edits.criteria.filter((item) => item.name.trim()).map((item) => ({
        name: item.name.trim(),
        pointLabel: linkedPoints(item.evidence),
        weight: Number(item.weight) > 0 && Number(item.weight) <= 100 ? Number(item.weight) : null,
        evidence: item.evidence,
      }))
    : original;
  const form = edits ? {
    date: edits.dueDate.trim(),
    wordCount: edits.wordCount.trim(),
    citationStyle: edits.citationStyle.trim(),
  } : undefined;
  const weightsChanged = !!edits && (edits.weightingMode !== "complete" ||
    criteria.length !== original.length ||
    criteria.some((item, index) => item.name !== original[index]?.name ||
      item.weight !== original[index]?.weight));
  const items = [...criteria];
  const names = new Set(items.map((item) => item.name.toLowerCase()));
  const extra = [
    ...(summary.instructions ?? []).map((evidence) => ({
      name: withoutBullet(evidence.excerpt), weight: null, evidence, suggested: false,
    })),
    ...(summary.reviewCandidates ?? []).map((item) => ({ ...item, suggested: true })),
  ].sort((left, right) => left.evidence.startOffset - right.evidence.startOffset);
  for (const item of extra) {
    if (!item.name || names.has(item.name.toLowerCase())) continue;
    items.push(item);
    names.add(item.name.toLowerCase());
  }
  return {
    form,
    unverifiedWeights: items.some((item) => item.suggested && item.weight !== null) ||
      ((summary.rubric.status === "incomplete" || weightsChanged) &&
        (criteria.some((item) => item.weight !== null) || !!edits?.criteria.some((item) => item.weight.trim()))),
    items: items.slice(0, MAX_REVIEW_ITEMS),
    truncated: items.length > MAX_REVIEW_ITEMS || Boolean(summary.instructionsTruncated),
    summary,
  };
}

/** Student-supplied lines are never attributed to a file or promoted to rubric criteria. */
export function withManualRequirements(review: ReturnType<typeof checklistFromSummary>, text: string) {
  const items = [...review.items];
  let truncated = review.truncated;
  for (const line of text.replace(/\u0000/gu, "").split(/\r\n?|\n/u)) {
    const name = line.trim();
    if (!name) continue;
    if (name.length > 500 || items.length >= MAX_REVIEW_ITEMS) {
      truncated = true;
      continue;
    }
    items.push({ name, evidence: null, weight: null });
  }
  return { ...review, items, truncated };
}

/** Direct and preview-based checks use the same bounded, source-linked list. */
export function pastedChecklist(text: string, summary = buildUploadedAssignmentSummary(text)) {
  return checklistFromSummary(summary);
}

const WORD = /[\p{Script=Latin}\p{Number}]+(?:['’-][\p{Script=Latin}\p{Number}]+)*/gu;

export function draftCounts(draft: string) {
  return {
    words: draft.match(WORD)?.length ?? 0,
    han: draft.match(/\p{Script=Han}/gu)?.length ?? 0,
  };
}

const COMMON = new Set(
  "and are for the from that this with your you any use must should have how about their more include discuss explain provide report essay assignment each one two".split(" "),
);

function terms(text: string) {
  const result = new Map<string, number>();
  for (const match of text.matchAll(WORD)) {
    const token = match[0].toLowerCase();
    if (token.length >= 3 && !COMMON.has(token)) result.set(token, match.index);
  }
  for (const match of text.matchAll(/(?=(\p{Script=Han})\p{Zs}{0,3}(\p{Script=Han}))/gu)) {
    result.set(match[1] + match[2], match.index);
  }
  return result;
}

export interface DraftLocation {
  text: string;
  line: number;
  start: number;
  end: number;
}

/** Locate shared words, never assign coverage or check an item for the student. */
export function findDraftLocations(names: string[], draft: string) {
  const matches: (DraftLocation | null)[] = names.map(() => null);
  const best = names.map(() => 0);
  const wanted = new Map<string, number[]>();
  names.forEach((name, index) => {
    for (const term of terms(name).keys()) {
      const group = wanted.get(term) ?? [];
      group.push(index);
      wanted.set(term, group);
    }
  });
  if (!wanted.size || !draft.trim()) return matches;

  let line = 0;
  for (const row of draft.matchAll(/[^\n]+|\n/gu)) {
    if (row[0] === "\n") {
      line++;
      continue;
    }
    const hits = new Map<number, { count: number; offset: number }>();
    for (const [word, offset] of terms(row[0])) {
      for (const index of wanted.get(word) ?? []) {
        const hit = hits.get(index) ?? { count: 0, offset };
        hit.count++;
        hits.set(index, hit);
      }
    }
    for (const [index, { count, offset }] of hits) {
      if (count <= best[index]) continue;
      best[index] = count;
      let start = row.index + Math.max(0, offset - 90);
      if (/[\uDC00-\uDFFF]/u.test(draft[start])) start++;
      let end = Math.min(start + 260, row.index + row[0].length);
      if (/[\uD800-\uDBFF]/u.test(draft[end - 1])) end--;
      matches[index] = { text: draft.slice(start, end), start, end, line: line + 1 };
    }
  }
  return matches;
}
