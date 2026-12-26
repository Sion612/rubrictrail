import { describe, expect, it } from "vitest";

import { buildUploadedAssignmentSummary as summarize, parseAssignmentFiles } from "@/lib/files/parse-assignment-files";
import { pastedChecklist } from "@/lib/requirement-review";

describe("explicit rubric table columns", () => {
  it.each([
    "| Criterion | Weight | Description |\n| --- | --- | --- |\n| Analysis | | 60% |\n| Structure | | 40% |",
    "Criterion\tWeight\tDescription\nAnalysis\t\t60%\nStructure\t\t40%",
    "Weight | Criterion | Description\n | Analysis | 60%\n | Structure | 40%",
    "| Weight | Criterion | Description |\n| | Analysis | 60% |\n| | Structure | 40% |",
    "Criterion | Weight | Description\nAnalysis | | 60%\nContent\nStructure | | 40%",
    "Rubric\nCriterion | Weight | Weight\nAnalysis | | 60%\nStructure | 40% |",
    "Rubric\nCriterion | Weight | Grade\nAnalysis | 70–80% | 60%\nStructure | ? | 40%",
  ])("keeps a missing weight blank when the description is a percentage in %s", (text) => {
    const { rubric } = summarize(text);
    expect(rubric.criteria.map(({ name, weight }) => [name, weight]))
      .toEqual([["Analysis", null], ["Structure", null]]);
    expect(rubric.status).toBe("incomplete");
    expect(rubric.totalWeight).toBeNull();
  });

  it.each([
    "| Criterion | Weight | Description |\n| --- | --- | --- |\n| Analysis | 60% | 80–100% for precise work |\n| Structure | 40% | 70% of ideas connected |",
    "评分项\t权重\t说明\nAnalysis\t６０％\t优秀 80–100%\nStructure\t４０％\t引用至少 75% 的资料",
    "Criterion | Excellent (80–100%) | Pass | Weighting (%)\nAnalysis | Strong | 50% | 60%\nStructure | 90% | | 40%",
  ])("reads explicit weights beside grade bands in %s", (text) => {
    const { rubric } = summarize(text);
    expect(rubric.criteria.map(({ name, weight }) => [name, weight]))
      .toEqual([["Analysis", 60], ["Structure", 40]]);
    expect(rubric.status).toBe("complete");
    for (const { evidence } of rubric.criteria) {
      expect(text.slice(evidence.startOffset, evidence.endOffset)).toEqual(evidence.excerpt);
    }
  });

  it("links Chinese criteria to their original cells and preserves directions below the table", () => {
    const text = "评分标准\n评分项 | 说明 | 权重\n分析 | 优秀 80–100% | ６０％\n结构 | 及格 60% | ４０％\n必须提交 PDF 文件";
    const { items } = pastedChecklist(text);
    expect(items.map(({ name, weight }) => [name, weight]))
      .toEqual([["分析", 60], ["结构", 40], ["必须提交 PDF 文件", null]]);
    expect(items[0].evidence?.excerpt).toBe("分析 | 优秀 80–100% | ６０％");
  });

  it("keeps marks distinct from percentages and skips grade labels and totals", () => {
    const text = "Criterion | Weight | Description\nAnalysis | 30 marks | 90%\nPass | 60% | Satisfactory\nTotal | 100% |";
    expect(summarize(text).rubric.criteria).toMatchObject([{ name: "Analysis", weight: null, pointLabel: "30 marks" }]);
  });

  it.each([
    "Weight\tCriterion\n60%\tAnalysis\n40%\tStructure",
    "权重\t评分项\n６０％\tAnalysis\n４０％\tStructure",
    "Criterion\tDescriptor\tWeight\nAnalysis\t90–100%\t60%\nStructure\t\t40%",
    "| Weight | Description | Criterion |\n| -- | -- | -- |\n| 60% | 80–100% | Analysis |\n| 40% | | Structure |",
    "说明\t评分项\t权重\n优秀 80–100%\tAnalysis\t60%\n一般 50–60%\tStructure\t40%",
    "No. | Criterion | Description | Weight\n1 | Analysis | 80% | 60%\n2 | Structure | 90% | 40%",
    "No. | Criterion | Weight | Description\n | Analysis | 60% | 90%\n | Structure | 40% | 60%",
    "Criterion | Weight\nAnalysis | 60%\nWeight\tCriterion\n40%\tStructure",
  ])("uses both named columns in the declared order for %s", (text) => {
    const { rubric } = summarize(text);
    expect(rubric.criteria.map(({ name, weight }) => [name, weight]))
      .toEqual([["Analysis", 60], ["Structure", 40]]);
    expect(rubric.status).toBe("complete");
  });

  it("keeps an empty leading cell and skips a row without a criterion", () => {
    const text = "Weight\tCriterion\tDescription\n\tAnalysis\t75%\n40%\t\tOther text";
    expect(summarize(text).rubric.criteria).toMatchObject([{ name: "Analysis", weight: null }]);
  });

  it("keeps the declared layout across groups and ends it at a new section", () => {
    const text = "Weight\tCriterion\tGrade\nGroup A\n60%\tAnalysis\t90%\nGroup B\n40%\tStructure\t80%\nCase data\n10%\tSales\t20%\nRubric\nEvidence\t10%";
    const { title, rubric } = summarize(text);
    expect(rubric.criteria.map(({ name, weight }) => [name, weight]))
      .toEqual([["Analysis", 60], ["Structure", 40], ["Evidence", 10]]);
    expect(title.value).toBeNull();
    for (const { evidence } of rubric.criteria) {
      expect(text.slice(evidence.startOffset, evidence.endOffset)).toEqual(evidence.excerpt);
    }
  });

  it("ignores repeated criterion columns and resets when a new table starts", () => {
    const text = "Criterion | Criterion | Weight\nAnalysis | Structure | 90%\n权重\t评分项\n10%\t论证";
    expect(summarize(text).rubric.criteria).toMatchObject([{ name: "论证", weight: 10 }]);
  });

  it("does not carry a column layout onto another PDF page", async () => {
    const first = "Weight | Description | Criterion\n60% | 80–100% | Analysis";
    const second = "40% | 70–89% | Structure";
    const text = first + "\n" + second;
    const parsed = await parseAssignmentFiles([new File([text], "rubric.txt")]);
    const summary = summarize({
      ...parsed,
      sources: [{
        ...parsed.sources[0], kind: "pdf", pageCount: 2, pages: [
          { pageNumber: 1, text: first, startOffset: 0, endOffset: first.length },
          { pageNumber: 2, text: second, startOffset: first.length + 1, endOffset: text.length },
        ],
      }],
    });
    expect(summary.rubric.criteria).toMatchObject([{ name: "Analysis", weight: 60, evidence: { page: 1 } }]);
  });

  it("does not apply the header to a separate file or infer a weight column without a heading", async () => {
    const parsed = await parseAssignmentFiles([
      new File(["Criterion | Weight | Description\nAnalysis | 60% | 80–100%"], "brief.txt"),
      new File(["Structure | 40% | 70–89%"], "notes.txt"),
    ]);
    expect(summarize(parsed).rubric.criteria).toMatchObject([{ name: "Analysis", weight: 60 }]);
    expect(summarize("Rubric\nAnalysis | 60% | 40%").rubric.criteria).toEqual([]);
  });
});
