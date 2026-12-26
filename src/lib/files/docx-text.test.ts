import { describe, expect, it } from "vitest";

import { extractDocxText } from "./docx-text";
import { buildUploadedAssignmentSummary } from "./parse-assignment-files";

const text = (value: string) => ({ type: "text", value });
const paragraph = (...children: unknown[]) => ({ type: "paragraph", children });
const row = (...cells: string[]) => ({
  type: "tableRow",
  children: cells.map((value) => ({
    type: "tableCell", children: [paragraph(text(value))], colSpan: 1, rowSpan: 1,
  })),
});

function read(...children: unknown[]) {
  return extractDocxText(new ArrayBuffer(0), async (_, options) => {
    expect(options?.externalFileAccess).toBe(false);
    expect(options?.includeEmbeddedStyleMap).toBe(false);
    const output = options?.transformDocument?.({ type: "document", children });
    expect(output).toMatchObject({ type: "document", children: [] });
    return { value: "<p>Discard conversion output</p>", messages: [] };
  });
}

describe("DOCX plain text", () => {
  it("keeps manual breaks separate while joining split text runs", async () => {
    const result = await read(paragraph(
      text("Rub"), text("ric"), { type: "break", breakType: "line" },
      text("Analysis"), { type: "tab" }, text("60%"),
      { type: "break", breakType: "page" }, text("Evidence | 40%"),
    ));
    expect(result.trim()).toBe("Rubric\nAnalysis\t60%\nEvidence | 40%");
    expect(buildUploadedAssignmentSummary(result).rubric.totalWeight).toBe(100);
  });

  it("keeps the criterion and its published weight together across a descriptor", async () => {
    const result = await read({
      type: "table",
      children: [
        row("Criterion", "Descriptor", "Weight"),
        row("Analysis", "Clear logic", "60%"),
        row("Evidence", "Verified claims", "40%"),
      ],
    });
    const { rubric } = buildUploadedAssignmentSummary(result);
    expect(rubric.criteria).toMatchObject([
      { name: "Analysis", weight: 60, evidence: { excerpt: "Analysis\tClear logic\t60%" } },
      { name: "Evidence", weight: 40, evidence: { excerpt: "Evidence\tVerified claims\t40%" } },
    ]);
    for (const { evidence } of rubric.criteria) {
      expect(result.slice(evidence.startOffset, evidence.endOffset)).toBe(evidence.excerpt);
    }
  });

  it("preserves leading blank weights and never borrows a percentage from the next row", async () => {
    const result = await read({
      type: "table",
      children: [row("权重", "评分项"), row("", "分析"), row("40%", "证据")],
    });
    expect(buildUploadedAssignmentSummary(result).rubric.criteria).toMatchObject([
      { name: "分析", weight: null }, { name: "证据", weight: 40 },
    ]);
  });

  it("does not fold ordinary tables or inline labels into rubric columns", async () => {
    const result = await read({ type: "table", children: [
      row("Analysis | 60%", "First note"), row("Evidence | 40%", "Last note"),
    ] });
    expect(result.trim()).toBe("Analysis | 60%\n\nFirst note\n\nEvidence | 40%\n\nLast note");
  });
});
