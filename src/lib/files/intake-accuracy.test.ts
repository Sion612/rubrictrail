import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  buildUploadedAssignmentSummary as summarize,
  parseAssignmentFiles,
} from "@/lib/files/parse-assignment-files";
import { createPastedAssignmentFiles } from "@/lib/pasted-text-intake";
import { draftFromUpload, validateUploadedProjectDraft } from "@/lib/uploaded-project";
import type { UploadFlowResult } from "@/lib/ui-types";

function draft(text: string) {
  const result: UploadFlowResult = {
    summary: summarize(text), intakeMethod: "paste", fileNames: [], sources: [],
    skippedFiles: [], totalWords: 0,
  };
  return draftFromUpload(result);
}

describe("confirmable deadline evidence", () => {
  it.each([
    ["Submission opens 1 June 2027\nDeadline: 18 June 2027", "2027-06-18"],
    ["Submission opens 1 June 2027, closes 18 June 2027 at 5pm", "2027-06-18"],
    ["Available from 2 June 2027, due 18 June 2027 at 16:00 BST", "2027-06-18"],
    ["Submission date: 7 Sep. 2027", "2027-09-07"],
    ["Due date\n7 Sept. 2027", "2027-09-07"],
    ["Submit by Feb. 12, 2027", "2027-02-12"],
    ["截止时间：2027年6月18日 16:00（北京时间）", "2027-06-18"],
    ["请于2027年6月18日前提交", "2027-06-18"],
    ["提交开放时间：2027/6/1\n提交截止日期：2027/6/18", "2027-06-18"],
    ["Due 2027-06-18\nDeadline: June 18th, 2027", "2027-06-18"],
    ["Deadline: 29 February 2028", "2028-02-29"],
    ["Please submit the report by Friday, 18 June 2027.", "2027-06-18"],
    ["请于２０２７年６月１８日２３：５９之前提交。", "2027-06-18"],
    ["请在2027年6月18日之前提交论文", "2027-06-18"],
    ["Due date: 18/06/2027", "2027-06-18"],
    ["Submit on or before 06/18/2027 by 5pm", "2027-06-18"],
    ["缴交截止日：2027.6.18 晚上八点", "2027-06-18"],
    ["请于2027年6月18日 16:00 前提交报告", "2027-06-18"],
    ["Submission window: 3 May 2027 until 18 June 2027", "2027-06-18"],
    ["任务发布日期 2027年6月1日，最晚于2027年6月18日交稿。", "2027-06-18"],
    ["请在 2027／06／18 晚上 11:59 前提交", "2027-06-18"],
    ["请于2027年5月30日晚上11点前提交至教学平台。", "2027-05-30"],
    ["Submit a 1,500-word report by 4 p.m. on Tuesday, 22 June 2027.", "2027-06-22"],
    ["Submission portal opens 1 June 2027. The portal closes on 18 June 2027 at 4pm.", "2027-06-18"],
    ["The submission portal will close at 4pm on 18 June 2027.", "2027-06-18"],
    ["Submit via Moodle by 18 June 2027.", "2027-06-18"],
    ["Submit your final report via the course portal by Friday, 18 June 2027.", "2027-06-18"],
    ["请于2027年6月18日（周五）23:59前提交终稿。", "2027-06-18"],
    ["Feedback due 20 June 2027\nSubmit by 18 June 2027", "2027-06-18"],
  ])("prefills the same checked calendar day for %s", (text, expected) => {
    expect(summarize(text).dueDate.status).toBe("found");
    expect(draft(text).dueDate).toBe(expected);
  });

  it.each([
    "Submission opens 1 June 2027",
    "Submissions available from 2027-06-01",
    "The lecture was cancelled due to weather on 18 June 2027.",
    "Due: 31 February 2027",
    "Due: 2027-02-29",
    "Due 03/05/2027",
    "Feedback due 10 July 2027",
    "Due on 13/22/2027",
    "Deadline: 18 June 2027 at 14:00 or 19 June 2027 at 5pm",
    "Submission date opens 1 June 2027",
    "Data collection deadline: 15 May 2027",
    "Deadline for extensions: 18 June 2027",
    "Feedback, due 3 May 2027",
    "报名截止：2027年6月1日",
    "Draft due: 2 June 2027; final: 18 June 2027",
    "Submission deadline: 2 June 2027 (draft), 18 June 2027 (final)",
    "初稿截止：2027年6月1日，终稿：2027年6月15日",
    "Due 18 June 2027" + ", 18 June 2027".repeat(5) + " or 19 June 2027",
    "Marks submission deadline: 30 June 2027",
    "本报告统计截止2027年6月1日的数据。",
    "截止日期由2027年6月1日延期至2027年6月18日",
    "Deadline: 3 May 2027; extended to 17 May 2027",
    "Due 3 May 2027 at 5pm BST or 17 May 2027 at 5pm BST",
    "提前提交于2027年6月1日开始",
    "Draft due 3 May 2027\nFinal due 10 May 2027",
    "Draft due: 7 June 2027\nSubmit your final report by 18 June 2027.",
    "初稿截止时间：2027年6月7日\n请于2027年6月18日（周五）23:59前提交终稿。",
    "Deadline: 18 June 2027 or 19 June 2027",
    "截止日期：2027年6月31日",
  ])("never says found with an empty control for %s", (text) => {
    expect(summarize(text).dueDate).toMatchObject({ status: "missing", value: null });
    expect(draft(text).dueDate).toBe("");
  });

  it("keeps exact, bounded evidence for both dates from separate sources", async () => {
    const files = await parseAssignmentFiles([
      new File(["Draft due: 2 June 2027 at 09:30"], "draft.txt"),
      new File(["Final deadline: 18 June 2027, 16:00 BST"], "final.txt"),
    ]);
    const summary = summarize(files);
    expect(summary.dueDate.value).toBeNull();
    expect(summary.deadlineCandidates?.map(({ iso, evidence }) =>
      [iso, evidence.fileName, evidence.excerpt])).toEqual([
        ["2027-06-02", "draft.txt", "Draft due: 2 June 2027 at 09:30"],
        ["2027-06-18", "final.txt", "Final deadline: 18 June 2027, 16:00 BST"],
      ]);
  });

  it("displays a labelled hand-in time as a candidate without deciding its meaning", () => {
    const text = "任务发布：2027-06-03\n交作业时间：2027-06-24 23:59";
    expect(draft(text).dueDate).toBe("");
    expect(summarize(text).deadlineCandidates).toMatchObject([
      { iso: "2027-06-24", evidence: { excerpt: "交作业时间：2027-06-24 23:59" } },
    ]);
    expect(summarize("开放提交时间：2027年6月1日").deadlineCandidates).toEqual([]);
    expect(summarize("提交时间：2027年6月1日开始").deadlineCandidates).toEqual([]);
  });

  it.each(["Time: 16:00 BST", "11:59 p.m. (UTC+8)", "时间：下午3点（北京时间）"])(
    "shows the adjacent time %s in the original, without changing the day",
    async (time) => {
      const text = "Deadline: 18 June 2027\n" + time;
      const parsed = await parseAssignmentFiles([new File([text], "brief.txt")]);
      const { dueDate, deadlineCandidates } = summarize(parsed);
      const evidence = deadlineCandidates?.[0].evidence;
      expect(dueDate.raw).toBe("18 June 2027");
      expect(evidence?.excerpt).toBe(text);
      expect(text.slice(evidence?.startOffset, evidence?.endOffset)).toBe(text);
      expect(draft(text).dueDate).toBe("2027-06-18");
    },
  );

  it("never borrows time from an unrelated line or another file", async () => {
    const label = "Deadline: 18 June 2027";
    const parsed = await parseAssignmentFiles([
      new File([label], "brief.txt"), new File(["Time: 16:00 BST"], "other.txt"),
    ]);
    expect(summarize(parsed).dueDate.evidence?.excerpt).toBe(label);
    expect(summarize(label + "\nFeedback time: 16:00 BST").dueDate.evidence?.excerpt).toBe(label);
  });

  it("retains the matched occurrence of a repeated date on a long line", () => {
    const text = "Heading\n    Available 18 June 2027 " + "Lorem ipsum. ".repeat(45) +
      "Deadline: 18 June 2027 at 16:00 BST";
    const { evidence } = summarize(text).dueDate;
    expect(evidence?.excerpt).toContain("Deadline: 18 June 2027 at 16:00 BST");
    expect(text.slice(evidence?.startOffset, evidence?.endOffset)).toBe(evidence?.excerpt);
  });

  it("does not carry a deadline label into a different file", async () => {
    const files = await parseAssignmentFiles([
      new File(["Deadline:"], "brief.txt"),
      new File(["2027-06-01"], "other.txt"),
    ]);
    expect(summarize(files).dueDate.value).toBeNull();
  });
});

describe("Chinese image text", () => {
  function image(text: string) {
    return parseAssignmentFiles([new File([new Uint8Array([1, 2, 3, 4])], "brief.png", { type: "image/png" })], {
      imageOcrAdapter: {
        inspect: async () => ({ width: 1200, height: 900 }),
        createSession: async () => ({ recognize: async () => text, terminate: async () => {} }),
      },
    });
  }

  it("reads spaced labels and a headed table but keeps unmodified OCR excerpts", async () => {
    const parsed = await image([
      "作业 题目 : 校园 取 餐 流程 分 析", "提交 开放 时 间 2027 年 6 月 1 日",
      "提 交 截 止 日 期 2027 年 6 月 18 日 16:00 BST",
      "字数 要 求 1500 字 (不 含 参考 文献 )", "引 用 格式 APA7",
      "评分 标准", "评分 项 权重 ”核对 重点",
      "流程 图 40% ， 交接 环节 和 顺序 清楚", "瓶颈 分 析 35% 分析 有 案例 事实 支持",
      "改进 建议 25% 两 项 建议 均 说 明理 由",
    ].join("\n\n"));
    const result = summarize(parsed);
    expect(result.title).toMatchObject({ value: "校园取餐流程分析", raw: "校园 取 餐 流程 分 析" });
    expect(result.deadlineCandidates?.map((i) => i.iso)).toEqual(["2027-06-18"]);
    expect(result.dueDate.value).toBe("2027 年 6 月 18 日");
    expect(result.wordCount).toMatchObject({ value: 1500, raw: "字数 要 求 1500 字" });
    expect(result.citationStyle).toMatchObject({ value: "APA 7", raw: "APA7" });
    expect(result.rubric.criteria.map((i) => [i.name, i.weight])).toEqual([
      ["流程图", 40], ["瓶颈分析", 35], ["改进建议", 25],
    ]);
    for (const { evidence } of [result.title, result.dueDate, result.wordCount, result.citationStyle, ...result.rubric.criteria]) {
      expect(evidence?.origin).toBe("ocr");
      expect(parsed.text.slice(evidence?.startOffset, evidence?.endOffset)).toBe(evidence?.excerpt);
    }
  });

  it("requires an explicit choice for a damaged closing label and ignores an opening label", async () => {
    const parsed = await image("开 放 提 交 : 2027 年 6 月 1 日\n堆 止 时 间 : 2027 年 6 月 18 日 16:00");
    const result = summarize(parsed);
    expect(result.dueDate.status).toBe("missing");
    expect(result.deadlineCandidates).toMatchObject([
      { iso: "2027-06-18", needsConfirmation: true, evidence: { excerpt: "堆 止 时 间 : 2027 年 6 月 18 日 16:00" } },
    ]);
    expect(summarize("堆 止 时 间 : 2027 年 6 月 18 日 16:00").deadlineCandidates).toEqual([]);
  });

  it("requires a weight header for table prose and keeps grade bands and penalties out", async () => {
    const parsed = await image([
      "评 分 标 准", "分析 50% 说明问题", "表 达 50% 说明过程",
      "评分 项 权重 核对重点", "销售 70% 的订单延误", "优秀 80–100% 标准",
      "迟 交 扣 分 10% 每天", "流程图 40% 或 50%", "参考 文献", "图 表 30% 未收录",
    ].join("\n"));
    expect(summarize(parsed).rubric.criteria).toEqual([]);
  });
});

describe("real intake patterns", () => {
  it("recognises the bundled separate rubric without a synthetic heading", async () => {
    const parsed = await parseAssignmentFiles(["assignment-brief", "rubric"].map((name) =>
      new File([readFileSync("samples/lumalane-" + name + ".txt", "utf8")], name + ".txt"),
    ));
    const { rubric } = summarize(parsed);
    expect(rubric.status).toBe("complete");
    expect(rubric.criteria.map((item) => item.weight)).toEqual([20, 25, 20, 25, 10]);
    for (const { name, evidence } of rubric.criteria) {
      expect(evidence.fileName).toBe("rubric.txt");
      expect(parsed.text.slice(evidence.startOffset, evidence.endOffset)).toContain(name);
    }
  });

  it("uses the separate rubric input even without a repeated heading", async () => {
    const parsed = await parseAssignmentFiles(createPastedAssignmentFiles({
      brief: "Length: 1,500 words\nCase data: 60% of orders are late",
      rubric: "Process map 60%\nRecommendations 40%",
    }));
    const { rubric } = summarize(parsed, { rubricSourceId: "source-2" });
    expect(rubric.status).toBe("complete");
    expect(rubric.criteria.map((item) => item.name)).toEqual(["Process map", "Recommendations"]);
    expect(rubric.criteria[1].evidence.sourceId).toBe("source-2");
    expect(rubric.criteria[1].evidence.excerpt).toBe("Recommendations 40%");
  });

  it("retains Chinese text and recognises compact criteria and wide punctuation", () => {
    const text = "作业名称：服务改进报告\n字数要求：2,000 字\n引用格式：APA 7\n评分标准：\n分析 60％\n建议 40%";
    expect(summarize(text)).toMatchObject({
      title: { value: "服务改进报告" }, wordCount: { value: 2000 }, citationStyle: { value: "APA 7" },
      rubric: { status: "complete", criteria: [{ name: "分析", weight: 60 }, { name: "建议", weight: 40 }] },
    });
  });

  it("shows conflicting weights with both excerpts and prevents implicit confirmation", () => {
    const text = "Rubric\nAnalysis 60%\nWriting 40%\nANALYSIS 25%";
    const { rubric } = summarize(text);
    expect(rubric.status).toBe("incomplete");
    expect(rubric.criteria.map((row) => row.evidence.excerpt))
      .toEqual(["Analysis 60%", "Writing 40%", "ANALYSIS 25%"]);
    const form = draft(text);
    expect(form.weightingMode).toBeNull();
    form.weightingMode = "not_complete";
    expect(validateUploadedProjectDraft(form, []).join(" ")).toMatch(/duplicate/i);
    form.criteria.pop();
    expect(validateUploadedProjectDraft(form, []).join(" ")).not.toMatch(/duplicate/i);
  });

  it.each([
    ["评分标准（总分 50 分）：流程图（15分）；分析（25 分）；表达（10分）。", ["流程图", "分析", "表达"]],
    ["Marking criteria (50 marks)\nProcess map: 15 marks\nAnalysis (25 pts)\nWriting - 10 points", ["Process map", "Analysis", "Writing"]],
    ["评分细则\n| 评分项 | 分值 |\n| 内容 | １５分 |\n| 论证 | 25分 |\n| 总计 | 40分 |", ["内容", "论证"]],
    ["Rubric\nMethod 30 points\nEvidence 70 points", ["Method", "Evidence"]],
  ])("retains point-based criteria without converting points to percentages in %s", (text, names) => {
    const summary = summarize(text);
    expect(summary.rubric.criteria.map((row) => row.name)).toEqual(names);
    expect(summary.rubric.status).toBe("incomplete");
    expect(summary.rubric.totalWeight).toBeNull();
    expect(draft(text).weightingMode).toBeNull();
    for (const { evidence, weight } of summary.rubric.criteria) {
      expect(weight).toBeNull();
      expect(text.slice(evidence.startOffset, evidence.endOffset)).toBe(evidence.excerpt);
      expect(evidence.excerpt).toMatch(/分|marks|points|pts/iu);
    }
  });

  it("keeps conflicting points visible without treating them as percentages or repeating identical rows", () => {
    const text = "评分标准\n分析 15分\n分析 25 分\n分析 15 分\n表达 10分";
    const { rubric } = summarize(text);
    expect(rubric.status).toBe("incomplete");
    expect(rubric.totalWeight).toBeNull();
    expect(rubric.criteria.map(({ evidence, weight }) => [evidence.excerpt, weight])).toEqual([
      ["分析 15分", null], ["分析 25 分", null], ["表达 10分", null],
    ]);
    const form = draft(text);
    expect(form.criteria.map((item) => item.weight)).toEqual(["", "", ""]);
    expect(validateUploadedProjectDraft(form, []).join(" ")).toMatch(/duplicate/i);
  });

  it("does not promote totals, grade bands, penalties or unlabelled marks into a rubric", () => {
    for (const source of [
      "评分标准\n总分：100分\n优秀 90–100分\n及格 60 分\n迟交扣除 5 分\n满分 50 分",
      "Rubric\nTotal: 100 marks\nPass 40 points\nGrade A: 80-100 marks\nLate penalty 10 points\nUp to 30 marks",
      "Case study\nRewards 35 points\nTeam score 50 points",
    ]) {
      expect(summarize(source).rubric.criteria).toEqual([]);
    }
  });

  it("never treats a zero percentage as a complete breakdown", () => {
    const text = "Rubric\nAnalysis 100%\nWriting 0%";
    expect(summarize(text).rubric.status).toBe("incomplete");
    expect(draft(text).weightingMode).toBeNull();
  });

  it("preserves a short unweighted list in the dedicated field, including list numbers", async () => {
    const parsed = await parseAssignmentFiles(createPastedAssignmentFiles({
      brief: "A fictional study\nDeadline: 10 June 2027",
      rubric: "数据质量\n1. Critical analysis\n2) Recommendations",
    }));
    const { rubric } = summarize(parsed, { rubricSourceId: "source-2" });
    expect(rubric.status).toBe("incomplete");
    expect(rubric.criteria.map(({ name, weight }) => [name, weight]))
      .toEqual([["数据质量", null], ["Critical analysis", null], ["Recommendations", null]]);
    expect(rubric.criteria[1].evidence.excerpt).toBe("1. Critical analysis");
  });

  it.each([
    "| Criterion | Weight |\n|:---|---:|\n| Critical analysis | 65% |\n| Structure | 35% |",
    "Criterion | Weight | Description\nCritical analysis | 65% | Good reasoning\nStructure | 35% | Clear",
    "评分标准\n1 | Critical analysis | ６５％\n2 | Structure | ３５％",
    "## Marking criteria\n1. Critical analysis (65%)\n2) Structure 35%",
    "评分标准\n一、Critical analysis（65％）\n二、Structure（35％）",
    "Criteria\nCritical analysis\n\n65%\n\nStructure\n\n35%",
  ])("recognises structured rubric content with exact source offsets for %s", (text) => {
    const { rubric } = summarize(text);
    expect(rubric.criteria.map(({ name, weight }) => [name, weight]))
      .toEqual([["Critical analysis", 65], ["Structure", 35]]);
    expect(rubric.status).toBe("complete");
    for (const { evidence, weight } of rubric.criteria) {
      expect(text.slice(evidence.startOffset, evidence.endOffset)).toBe(evidence.excerpt);
      expect(evidence.excerpt.normalize("NFKC")).toContain(String(weight));
    }
  });

  it("does not attach unrelated weights across files, or promote mark bands, totals and prose", async () => {
    const parsed = await parseAssignmentFiles([
      new File(["Rubric\nCriterion\nWeight\nPass\nFail\nAnalysis"], "rubric.txt"),
      new File(["100%\nMore information.\nWork is optional."], "appendix.txt"),
    ]);
    expect(summarize(parsed).rubric.criteria.some((row) => row.weight !== null)).toBe(false);
    expect(summarize("Rubric\n| Analysis | 60% | 40% |\nTotal 100%\nWord count: 1000 words ±10%").rubric.criteria)
      .toEqual([]);
  });

  it.each([
    ["1500 words", 1500],
    ["**Word limit:** 2000 words", 2000],
    ["请撰写不少于1500字的报告，引用至少3篇论文。", 1500],
    ["请分析1500字的案例材料。", null],
    ["Length: 1000–1500 words\nAppendix length: 150 words", null],
    ["Maximum of 1,500 words (excluding references)", 1500],
    ["字数要求：1800", 1800],
    ["篇幅要求：不少于1,800字", 1800],
    ["字数要求：２，０００字", 2000],
    ["500 words of customer reviews were collected.", null],
    ["Write a 1,500-word report and a 500-word analysis.", null],
    ["Length: 1000–1500 words", null],
    ["字数要求：1000字至1500字", null],
    ["Word count: 900 words; Word limit: 1300 words", null],
    ["Word count: 1,20 words", null],
    ["Word count: 900 words\nWord limit: 1300 words", null],
    ["要求：写一篇1000至1600字的报告", null],
  ])("recognises a single explicit size without rounding a range in %s", (text, count) => {
    expect(summarize(text).wordCount.value).toBe(count);
  });

  it.each([
    "评分标准\n优秀：90-100%",
    "Rubric\n60% of orders were late\n40% of respondents agreed",
    "Rubric\nA grade 90–100%\nB grade 80–89%",
    "Rubric\nCase data\nRevenue 60%\nCost 40%",
    "Rubric\nAnalysis 1060%\nWriting 40-50%",
    "Rubric\nSales rose 40%\nCosts fell 60%",
  ])("does not create a complete marking scheme from descriptions or performance bands in %s", (text) => {
    expect(summarize(text).rubric.criteria).toEqual([]);
    expect(draft(text).weightingMode).toBeNull();
  });

  it("does not mistake descriptors after weighted criteria for more bare criteria", async () => {
    const parsed = await parseAssignmentFiles(createPastedAssignmentFiles({
      brief: "Case report",
      rubric: "Analysis 60%\nThis criterion assesses problem solving\nWriting 40%\nClear expression in academic English",
    }));
    expect(summarize(parsed, { rubricSourceId: "source-2" }).rubric).toMatchObject({
      status: "complete", criteria: [{ name: "Analysis" }, { name: "Writing" }],
    });
  });

  it.each([
    ["Do not use APA citation style. Use Harvard referencing.", "Harvard"],
    ["References: Harvard Business School case study", null],
    ["Citation style: APA or MLA", null],
    ["引用格式：GB/T 7714-2015", "GB/T 7714-2015"],
  ])("requires positive citation guidance for %s", (text, expected) => {
    expect(summarize(text).citationStyle.value).toBe(expected);
  });

  it.each([
    ["作业题目：我的供应链报告；截止日期：2027年6月18日 23:59；字数：1500字；引用格式：APA 7。\n评分标准：分析 60%，建议 40%。",
      "我的供应链报告", ["分析", "建议"]],
    ["Assignment title: Customer audit | Due date: 14 June 2027, 4pm BST | Word limit: 1500 words\nMarking criteria: Process map 60%; Analysis 40%.",
      "Customer audit", ["Process map", "Analysis"]],
    ["题目：课堂报告\n字数：1500字\n评分标准：流程图（60%）；问题分析（40%）。",
      "课堂报告", ["流程图", "问题分析"]],
  ] as const)("keeps individual inline field and rubric offsets for %s", async (text, title, names) => {
    const parsed = await parseAssignmentFiles([new File([text], "example.txt")]);
    const result = summarize(parsed);
    expect(result.title.value).toBe(title);
    expect(result.wordCount.value).toBe(1500);
    expect(result.rubric.criteria.map((item) => item.name)).toEqual(names);
    expect(result.rubric.criteria.map((item) => item.weight)).toEqual([60, 40]);
    for (const { name, evidence } of result.rubric.criteria) {
      expect(evidence.fileName).toBe("example.txt");
      expect(parsed.text.slice(evidence.startOffset, evidence.endOffset)).toBe(evidence.excerpt);
      expect(evidence.excerpt).toContain(name);
      expect(evidence.excerpt.match(/%/gu)).toHaveLength(1);
    }
  });

  it("keeps inline percentages out of the rubric without clear weight boundaries", () => {
    for (const source of [
      "Case data: delays 75%, returns 25%",
      "Rubric: 70% of orders arrived late; 30% of orders were damaged.",
      "Assessment criteria: see the course site.\nRevenue 60%\nCosts 40%",
      "Rubric: Excellent 90–100%, good 70–89%.",
    ]) {
      expect(summarize(source).rubric.criteria).toEqual([]);
    }
  });

  it("does not use a submission instruction or list heading as a title", () => {
    for (const text of ["Submit your assignment by 23:59 on Sunday 20 June 2027.", "作业要求：\n1. 分析问题。",
      "任务发布：2027-06-03\n交作业时间：2027-06-24 23:59", "Requirements:\n- [ ] Describe the process.",
      "Case data:\n- 70% of respondents agree.", "This is a case study. Please include a chart.",
      "Course title: History\nAssignment opens on 3 July 2027\nFeedback due 20 July 2027",
      "报告需要包括：背景、方法、结果、反思。"]) {
      expect(summarize(text).title.value).toBeNull();
    }
    expect(summarize("# Data visualisation\n**Due:** 14 June 2027").title.value).toBe("Data visualisation");
  });

  it.each([
    "Rubric: Analysis 60%; Writing 30%.\nRequirements: Submit as PDF; Late submission penalty: 10%",
    "评分标准：研究分析60%，表达30%。\n报告要求：提交PDF；查重率低于10%",
    "Rubric\nAnalysis 60%\nWriting 30%\nLate submission deduction 10%",
    "Rubric: Analysis 60%; Writing 30%; Similarity below 10%.",
    "评分标准：研究分析60%，表达30%，查重率低于10%。",
  ])("never completes the rubric using a penalty or similarity threshold in %s", (source) => {
    const summary = summarize(source);
    expect(summary.rubric.criteria.map(({ weight }) => weight)).toEqual([60, 30]);
    expect(summary.rubric.status).toBe("incomplete");
    expect(draft(source).weightingMode).toBeNull();
  });

  it("never rewrites a semicolon as an evidence newline or joins separated requirements to a rubric", async () => {
    const parsed = await parseAssignmentFiles([
      new File(["Assignment title: Test"], "brief.txt"),
      new File(["Rubric\nRequirements: Analysis; 60%; Recommendations; 40%"], "notes.txt"),
    ]);
    expect(summarize(parsed).rubric.criteria).toEqual([]);
    for (const evidence of summarize(parsed).instructions ?? []) {
      expect(parsed.text.slice(evidence.startOffset, evidence.endOffset)).toBe(evidence.excerpt);
    }
  });

  it("does not make case numbers, word tolerance or deadlines into a rubric", () => {
    expect(summarize("Word limit: 2,000 words ±10%\nRevenue: 40%\nCosts: 60%").rubric.criteria).toEqual([]);
  });
});
