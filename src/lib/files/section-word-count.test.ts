import { describe, expect, it } from "vitest";
import {
  buildUploadedAssignmentSummary as summarize,
  parseAssignmentFiles,
} from "@/lib/files/parse-assignment-files";
import { draftFromUpload } from "@/lib/uploaded-project";

describe("assignment word count and section budgets", () => {
  it.each([
    "Part A word limit: 500 words\nPart B word limit: 500 words",
    "Introduction length: 250 words\nMain discussion: 1,500 words\nConclusion: 250 words",
    "Section 1: 500-word analysis\nSection 2: 1,500 words",
    "Part A: Write a 500-word analysis.\nPart B: Prepare a slide deck.",
    "Length: 3 pages\nAppendix length: 150 words",
    "Word count: 500 words per section",
    "Word limit: 300 words for the abstract",
    "Write a 500-word analysis for each question.",
    "第一部分字数：500字\n第二部分字数：500字",
    "摘要字数：300字\n正文：2,000字",
    "每题字数要求：不少于500字",
    "字数：500字（每题）",
  ])("leaves the whole assignment blank for %s", (text) => {
    const summary = summarize(text);
    expect(summary.wordCount).toEqual({ value: null, raw: null, status: "missing", evidence: null });
    expect(draftFromUpload({
      summary, intakeMethod: "paste", fileNames: [], sources: [], skippedFiles: [], totalWords: 0,
    }).wordCount).toBe("");
  });

  it.each([
    ["Abstract word limit: 200 words", "Overall word limit: 2,000 words ±10%"],
    ["引言字数要求：200字", "总字数：２，０００字（不含引言）"],
  ])("preserves the source of the explicit total alongside %s", async (section, total) => {
    const files = await parseAssignmentFiles([
      new File([section], "instructions.txt"),
      new File([total], "brief.txt"),
    ]);
    const field = summarize(files).wordCount;
    expect(field).toMatchObject({
      value: 2000, status: "found", evidence: { sourceId: files.sources[1].id, excerpt: total },
    });
  });

  it("still leaves conflicting totals and ranges for manual entry", () => {
    const conflict = "Word count: 900 words\nIntroduction length: 250 words\nWord limit: 1300 words";
    const range = "Length: 1000–1500 words\nAppendix length: 150 words";
    expect(summarize(conflict).wordCount.value).toBeNull();
    expect(summarize(range).wordCount.value).toBeNull();
  });

  it("keeps an overall limit when section names appear in the exclusions", () => {
    const text = "Word count: 2,000 words (excluding the abstract and appendix)";
    expect(summarize(text).wordCount.value).toBe(2000);
  });
});
