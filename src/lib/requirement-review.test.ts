import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildUploadedAssignmentSummary, parseAssignmentFiles } from "@/lib/files/parse-assignment-files";
import {
  checklistFromSummary,
  findDraftLocations,
  pastedChecklist,
  draftCounts,
} from "@/lib/requirement-review";

describe("standalone checks", () => {
  it.each([
    ["评分标准：\n流程分析 60%\n改进建议 40%", "必须附上访谈记录。", "请至少引用三篇文献。"],
    ["Rubric:\nProcess analysis 60%\nRecommendations 40%", "You must attach the interview transcript.", "Cite at least three sources."],
    ["Rubric:\nAnalysis 18 marks\nEvidence 12 marks", "Please attach a transcript.", "Do not include participant names."],
  ])("keeps explicit instructions after the last row of %s", async (rubric, first, second) => {
    const text = [rubric, "", first, second].join("\n");
    const parsed = await parseAssignmentFiles([new File([text], "brief.txt")]);
    for (const source of [text, parsed]) {
      const summary = buildUploadedAssignmentSummary(source);
      const list = checklistFromSummary(summary);
      expect(summary.rubric.criteria).toHaveLength(2);
      expect(list.items.slice(2).map(({ name, weight }) => [name, weight]))
        .toEqual([[first, null], [second, null]]);
      for (const { evidence } of list.items.slice(2)) {
        const original = typeof source === "string" ? source : source.text;
        expect(original.slice(evidence?.startOffset, evidence?.endOffset)).toBe(evidence?.excerpt);
      }
    }
  });

  it.each([
    ["Deliverables:", "Part A: A 1,000-word report (PDF).", "Part B: A slide deck (PPTX)."],
    ["Submission requirements:", "Task 1: A process map.", "Deliverable 2: An appendix."],
    ["提交要求：", "第一部分：分析报告（PDF）。", "第二部分：答辩演示文稿（PPT）。"],
    ["作业要求：", "任务一：绘制流程图。", "交付物２：提出两项改进建议。"],
    ["Deliverables:", "Upload a report in PDF format.", "Upload a separate slide deck."],
    ["提交要求：", "上传分析报告。", "上传答辩演示文稿。"],
  ])("retains each deliverable under %s starting with %s", async (heading, first, second) => {
    const rubric = "Rubric\nAnalysis 60%\nStyle 40%";
    const section = [heading, first, second].join("\n");
    for (const text of [section + "\n" + rubric, rubric + "\n" + section]) {
      const parsed = await parseAssignmentFiles([new File([text], "brief.txt")]);
      for (const source of [text, parsed]) {
        const summary = buildUploadedAssignmentSummary(source);
        const list = checklistFromSummary(summary);
        expect(summary.rubric.criteria.map(({ weight }) => weight)).toEqual([60, 40]);
        expect(list.items.slice(2).map(({ name, weight, suggested }) => [name, weight, suggested]))
          .toEqual([[first, null, false], [second, null, false]]);
        for (const { evidence } of list.items.slice(2)) {
          const original = typeof source === "string" ? source : source.text;
          expect(original.slice(evidence?.startOffset, evidence?.endOffset)).toBe(evidence?.excerpt);
        }
      }
    }
  });

  it("keeps inline parts within a requirements list and stops at case observations", () => {
    const source = [
      "Deliverables: Part A: Report; Part B: Slides",
      "Case data", "Part C: A customer interview.", "Upload the archived files.",
    ].join("\n");
    expect(pastedChecklist(source).items.map(({ name }) => name))
      .toEqual(["Part A: Report", "Part B: Slides"]);
  });

  it.each([
    ["Deliverables", "Upload date: 12 July", "Part 1: Essay", "Part 2: Slides"],
    ["Deliverables", "Upload deadline: 18 June 2027", "Upload your PDF", "Upload your slides"],
    ["提交要求：", "上传时间：2027 年 6 月 18 日", "第一部分：流程图。", "第二部分：访谈记录。"],
  ])("skips %s metadata %s without dropping subsequent items", (heading, metadata, first, second) => {
    for (const lines of [[metadata, first, second], [first, metadata, second]]) {
      const text = [heading, ...lines, "Case data", "Part B: A separate note.", "Task 1: A sample description."].join("\n");
      expect(pastedChecklist(text).items.map(({ name }) => name)).toEqual([first, second]);
    }
  });

  it("does not open a list from an upload date or continue across files", async () => {
    const parsed = await parseAssignmentFiles([
      new File(["Deliverables\nUpload date: 12 July\nPart A: Essay"], "brief.txt"),
      new File(["Upload date: 14 July\nPart B: A separate note.\nUpload your slides."], "notes.txt"),
    ]);
    const { items } = checklistFromSummary(buildUploadedAssignmentSummary(parsed));
    expect(items.map(({ name }) => name)).toEqual(["Part A: Essay"]);
    expect(items[0].evidence?.fileName).toBe("brief.txt");
  });

  it.each([
    ["Deliverables", "Part A: Essay", "; ", "Part B: Slides"],
    ["提交要求：", "任务一：流程图；请注明来源", "；", "任务二：附录"],
  ])("splits labelled parts on a separate line under %s", async (heading, first, divider, second) => {
    const text = [heading, "  " + first + divider + second].join("\n");
    const file = await parseAssignmentFiles([new File([text], "brief.txt")]);
    for (const source of [text, file]) {
      const { items } = checklistFromSummary(buildUploadedAssignmentSummary(source));
      expect(items.map(({ name }) => name)).toEqual([first, second]);
      for (const { name, evidence } of items) {
        const original = typeof source === "string" ? source : source.text;
        expect(original.slice(evidence?.startOffset, evidence?.endOffset)).toBe(name);
      }
    }
  });

  it.each([
    "Criterion | Criterion | Weight\nResearch | | 60%\nStructure | | 40%",
    "Weight | Criterion | Description\n | Analysis | 60%\n | Structure | 40%",
    "评分项 | 评分项 | 权重\n分析 | | 60%\n结构 | | 40%",
  ])("does not recover rejected table weights as suggested checks in %s", (text) => {
    const { items, summary } = pastedChecklist(text + "\nDeliverables\nPart A: Essay");
    expect(summary.reviewCandidates).toEqual([]);
    expect(items.every(({ weight }) => weight === null)).toBe(true);
    expect(items.at(-1)?.name).toBe("Part A: Essay");
  });

  it("keeps rubric descriptions, observations and unrelated files out of the checklist", async () => {
    const text = [
      "Rubric", "Design 60%", "You must justify your design for full marks.", "Evidence 40%",
      "Excellent work uses relevant examples.", "分析结果显示满意度上升。", "Attach a consent form.",
      "Case data", "You must call before collecting the keys.", "必须先登记。",
    ].join("\n");
    const parsed = await parseAssignmentFiles([
      new File([text], "brief.txt"),
      new File(["Background\nPlease contact the museum."], "case.txt"),
    ]);
    const review = checklistFromSummary(buildUploadedAssignmentSummary(parsed));
    expect(review.items.map(({ name }) => name)).toEqual(["Design", "Evidence", "Attach a consent form."]);
    expect(review.items[2].evidence?.fileName).toBe("brief.txt");
  });

  it("distinguishes brief instructions from case observations and rubric weights", () => {
    const summary = buildUploadedAssignmentSummary(
      readFileSync("samples/lumalane-assignment-brief.txt", "utf8"),
    );
    const list = checklistFromSummary(summary);
    expect(list.items.map((item) => item.name).join("\n")).toContain("current-state process map");
    expect(list.items.map((item) => item.name).join("\n")).toContain("case facts");
    expect(list.items.map((item) => item.name).join("\n")).not.toMatch(/Pickers collect|overtime: 26/);
    expect(list.items.every((item) => item.weight === null)).toBe(true);
  });

  it("preserves exact references to file lines without inferring a grade", async () => {
    const brief = "Your report must:\n1. Explain customer delays.\n2. Include a process map.";
    const parsed = await parseAssignmentFiles([
      new File([brief], "brief.txt"), new File(["Analysis 70%\nWriting 30%"], "rubric.txt"),
    ]);
    const list = checklistFromSummary(buildUploadedAssignmentSummary(parsed));
    expect(list.items.map((item) => item.weight)).toEqual([70, 30, null, null]);
    expect(list.items.at(-1)?.evidence?.fileName).toBe("brief.txt");
    expect(list.items[0].evidence?.fileName).toBe("rubric.txt");
    for (const { evidence } of list.items) {
      expect(parsed.text.slice(evidence?.startOffset, evidence?.endOffset)).toBe(evidence?.excerpt);
    }
  });

  it.each([
    ["作业要求：", "1. 绘制取餐流程图。", "2. 分析排队瓶颈。", "3. 提出两项改进建议，说明依据。"],
    ["Requirements:", "1. Draw a service map.", "2. Explain the hand-off.", "3. Propose a solution."],
    ["作业要求：", "１．绘制取餐流程图。", "２．分析排队瓶颈。", "３．提出两项改进建议。"],
  ])("keeps the whole numbered instruction and its section after %s %s", async (...lines) => {
    const brief = lines.join("\n");
    const file = await parseAssignmentFiles([new File([brief], "brief.txt")]);
    for (const source of [file, brief]) {
      const summary = buildUploadedAssignmentSummary(source);
      expect(summary.instructions?.map((item) => item.excerpt)).toEqual(lines.slice(1));
      const list = checklistFromSummary(summary);
      expect(list.items.some((item) => item.suggested)).toBe(false);
      expect(list.items.map((item) => item.name)).toEqual(lines.slice(1).map((row) => row.slice(2).trim()));
    }
  });

  it.each([
    ["作业要求", "绘制取餐流程图。", "分析排队瓶颈。", "提出两项改进建议，说明依据。", "案例背景"],
    ["Requirements", "Draw the service map.", "Explain the bottleneck.", "Propose two improvements.", "Case data"],
  ])("keeps unnumbered Word paragraphs under %s but stops at case data", (heading, first, second, third, end) => {
    // A Word auto-numbered list has no bullet characters in the extracted text.
    const text = [heading, first, second, third, end, first, third].join("\n\n");
    const summary = buildUploadedAssignmentSummary(text);
    expect(summary.instructions?.map((item) => item.excerpt)).toEqual([first, second, third]);
    for (const item of summary.instructions ?? []) {
      expect(item.startOffset).toBeLessThan(text.indexOf(end));
      expect(text.slice(item.startOffset, item.endOffset)).toBe(item.excerpt);
    }
  });

  it("accepts a bare checklist with neither deadline nor course details", () => {
    expect(pastedChecklist("Compare suppliers\nInclude a risk table").items.map((item) => item.name))
      .toEqual(["Compare suppliers", "Include a risk table"]);
    const chinese = pastedChecklist("作业要求：\n一、说明流程瓶颈。\n二、列出三项建议。\n评分标准：\n论证 60％\n表达 40％");
    expect(chinese.items.map((item) => item.name)).toEqual(["论证", "表达", "说明流程瓶颈。", "列出三项建议。"]);
  });

  it.each([
    ["作业要求：1. 分析延迟原因；2. 提出三项建议。", ["分析延迟原因", "提出三项建议。"]],
    ["Requirements: 1. Explain the current process. 2. Include a customer map.", ["Explain the current process.", "Include a customer map."]],
    ["You must:\n(a) contrast two strategies;\n(b) use three articles;", ["contrast two strategies;", "use three articles;"]],
    ["**Requirements**\n- [ ] Include a dictionary.\n- [x] Explain uncertainties.", ["Include a dictionary.", "Explain uncertainties."]],
    ["This is a case study. Please include an executive summary. Submit a report.", ["Please include an executive summary.", "Submit a report."]],
    ["报告需要包括：背景、方法、结果、反思。", ["背景、方法、结果、反思。"]],
  ])("preserves ordered requirements and the original evidence in %s", (text, names) => {
    const { items } = pastedChecklist(text);
    expect(items.map((item) => item.name)).toEqual(names);
    for (const { name, evidence, weight } of items) {
      expect(evidence?.excerpt).toContain(name);
      expect(text.slice(evidence?.startOffset, evidence?.endOffset)).toBe(evidence?.excerpt);
      expect(weight).toBeNull();
    }
  });

  it("accepts a raw weighted list and excludes date and word-count metadata", () => {
    const review = pastedChecklist("Deadline: 18 June 2027\nWord count: 500 words\nProcess map 60%\nWriting 40%");
    expect(review.items.map((item) => item.name)).toEqual(["Process map", "Writing"]);
    expect(review.items[0].weight).toBe(60);
    expect(pastedChecklist("Due 18 June 2027\nWord limit: 300 words").items).toHaveLength(0);
  });

  it("retains explicit point labels through import edits only while the source is linked", () => {
    const text = "Rubric\nDesign 18 marks\nWriting (2.5 pts)";
    const { summary, items } = pastedChecklist(text);
    expect(items.map((item) => item.pointLabel)).toEqual(["18 marks", "2.5 pts"]);
    const edited = checklistFromSummary(summary, {
      title: "", course: "", dueDate: "", citationStyle: "", wordCount: "", weightingMode: null,
      criteria: [
        { name: "Writing", weight: "", evidence: items[1].evidence, manualSourceLocator: null },
        { name: "New row", weight: "", evidence: null, manualSourceLocator: null },
      ],
    });
    expect(edited.items.map((item) => [item.name, item.pointLabel, item.weight])).toEqual([
      ["Writing", "2.5 pts", null], ["New row", undefined, null],
    ]);
    expect(pastedChecklist("Discuss 25 points of interest").items[0]?.pointLabel).toBeUndefined();
  });

  it("supports a bounded fallback so an undetected requirement is never invented", () => {
    const { items, truncated } = pastedChecklist(Array.from({ length: 61 }, (_, i) => "- Topic " + i).join("\n"));
    expect(items).toHaveLength(50);
    expect(truncated).toBe(true);
    expect(pastedChecklist("    ").items).toEqual([]);
  });

  it("provides exact draft passages only as navigation hints, including Chinese", () => {
    const draft = "Context first.\n\nA process map shows the queue.\n分析了流程瓶颈。";
    const hits = findDraftLocations(["Process map", "Recommendations", "说明流程瓶颈。"], draft);
    expect(hits[0]).toMatchObject({ text: "A process map shows the queue.", line: 3 });
    expect(hits[1]).toBeNull();
    expect(hits[2]?.text).toBe("分析了流程瓶颈。");
    for (const hit of hits) if (hit) expect(draft.slice(hit.start, hit.end)).toBe(hit.text);
    expect(findDraftLocations(["Discuss the analysis"], "The comparison is clear.")).toEqual([null]);
    expect(findDraftLocations(["map"], "A roadmap.")).toEqual([null]);
  });

  it("preserves mixed numbered lists and distinguishes goals from marks", () => {
    expect(pastedChecklist("1. Explain delays\n2. Timeline\n3. Evidence").items.map((item) => item.name))
      .toEqual(["Explain delays", "Timeline", "Evidence"]);
    expect(pastedChecklist("作业要求：\n分析原因\n流程图\n附录").items.map((item) => item.name))
      .toEqual(["分析原因", "流程图", "附录"]);
    expect(pastedChecklist("引用至少三份同行评议论文").items[0]?.name).toBe("引用至少三份同行评议论文");
    const target = pastedChecklist("Must improve returns by 20%\nCompare suppliers");
    expect(target.items.map((item) => [item.name, item.weight]))
      .toEqual([["Must improve returns by 20%", null], ["Compare suppliers", null]]);
    expect(pastedChecklist("Sales rose 40%\nCosts fell 60%").items.some((item) => item.weight !== null)).toBe(false);
  });

  it.each([
    ["1. Research design\n2. Data collection\n3. Results\n4. Limitations", ["Research design", "Data collection", "Results", "Limitations"]],
    ["Process map 60%\nRecommendations 40%", ["Process map", "Recommendations"]],
    ["分析 60％\n建议 40％", ["分析", "建议"]],
    ["报告要求：\n（一）分析原因\n（二）评价风险", ["分析原因", "评价风险"]],
    ["报告要求：\n•建立模型\n•记录来源", ["建立模型", "记录来源"]],
    ["Assessment requirements:\n1. Findings\n2. Conclusion", ["Findings", "Conclusion"]],
  ])("keeps independent checks aligned between direct and imported inputs for %s", async (text, names) => {
    const parsed = await parseAssignmentFiles([new File([text], "guidance.txt")]);
    const summary = buildUploadedAssignmentSummary(parsed);
    const list = checklistFromSummary(summary);
    expect(list.items.map((item) => item.name)).toEqual(names);
    expect(pastedChecklist(text).items.map((item) => item.name)).toEqual(names);
    for (const { evidence } of list.items) {
      expect(evidence?.fileName).toBe("guidance.txt");
      expect(parsed.text.slice(evidence?.startOffset, evidence?.endOffset)).toBe(evidence?.excerpt);
    }
  });

  it("respects removal in the import form even when a criterion starts with a verb", () => {
    const summary = buildUploadedAssignmentSummary("评分标准\n分析 60%\n建议 40%");
    const list = checklistFromSummary(summary, {
      title: "", course: "", dueDate: "", citationStyle: "", wordCount: "", weightingMode: null,
      criteria: [{ name: "建议", weight: "40", evidence: summary.rubric.criteria[1].evidence, manualSourceLocator: null }],
    });
    expect(list.items.map((item) => item.name)).toEqual(["建议"]);
  });

  it("finds long-line evidence without inventing an excerpt or losing its offsets", () => {
    const draft = "😀".repeat(900) + " bottleneck reduction " + "a ".repeat(2000);
    const [hit] = findDraftLocations(["bottleneck"], draft);
    expect(hit?.text).toContain("bottleneck");
    expect(hit?.text.length).toBeLessThanOrEqual(260);
    expect(draft.slice(hit?.start, hit?.end)).toBe(hit?.text);
  });

  it("allows OCR spaces between Han characters without changing excerpts or joining lines", () => {
    const text = "评 分 标 准\n分 析 | 100%";
    const item = pastedChecklist(text).items[0];
    expect(item.name).toBe("分 析");
    expect(item.evidence?.excerpt).toBe("分 析 | 100%");
    expect(item.suggested).not.toBe(true);
    expect(findDraftLocations([item.name], "第一行\n深入分析问题。")[0]?.line).toBe(2);
    expect(findDraftLocations(["分析"], "分　析")[0]?.text).toBe("分　析");
    expect(findDraftLocations(["分析"], "分\n析")).toEqual([null]);
  });

  it("reports English tokens and Han characters separately", () => {
    expect(draftCounts("流程分析 is well-designed.")).toEqual({ words: 2, han: 4 });
  });
});
