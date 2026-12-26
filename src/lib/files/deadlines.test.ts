import { describe, expect, it } from "vitest";
import { deadlineMatches } from "@/lib/files/deadlines";
import { buildUploadedAssignmentSummary as summarize } from "@/lib/files/parse-assignment-files";

describe("submission date roles", () => {
  it.each([
    "Submission: 1 June 2027 (opens)",
    "Submissions: 1 June 2027 onwards",
    "Opening submission date: 1 June 2027",
    "开放提交日期：2027年6月1日",
    "开始提交日期：2027年6月1日",
    "提交日期：2027年6月1日起开放",
    "提交日期：2027年6月1日 09:00 开始提交",
    "Submission: 1 June 2027 (opens at 9am)",
    "Submission: 1 June 2027 9am (opens)",
    "Deadline to request an extension: 1 June 2027",
    "The deadline for requesting an extension is 1 June 2027",
    "Deadline for applying for an extension: 1 June 2027",
    "Extension request deadline: 1 June 2027",
    "Requests for an extension due 1 June 2027",
    "申请延期截止时间：2027年6月1日",
    "延期申请截止日期：2027年6月1日",
  ])("excludes non-submission dates even without another candidate in %s", (text) => {
    const result = summarize(text);
    expect(result.deadlineCandidates).toEqual([]);
    expect(result.dueDate).toMatchObject({ status: "missing", value: null });
  });

  it.each([
    "请在2027年6月18日截止提交。",
    "请于2027年6月18日截止前提交",
    "请于2027年6月18日截止前完成提交",
    "请于2027年6月18日截止前上传报告",
    "请于2027年6月18日截止之前提交",
    "2027年6月18日截止（北京时间）",
    "提交日期：2027年6月1日开放，2027年6月18日截止（北京时间）",
    "提交开放：2027年6月1日 截止日期：2027年6月18日",
    "开放时间：2027年6月1日 截止：2027年6月18日",
    "提交日期：2027年6月1日开放 截止日期：2027年6月18日",
    "Submission: 1 June 2027 (opens), 18 June 2027 (closes)",
    "Submission: 1 June 2027 (open) – 18 June 2027 (closed)",
    "Submission: 1 June 2027 (opens 9am), 18 June 2027 (closes 5pm)",
    "Submission: 1 June 2027 9am (opens), 18 June 2027 5pm (closes)",
    "Submission: 1 June 2027 at 9:30 a.m. UTC (opens), 18 June 2027 at 5 p.m. UTC (closes)",
    "Submission: 18 June 2027 5 PM (closes), 1 June 2027 9 AM (opens)",
    "Submission deadline: 18 June 2027 5pm (open book)",
    "Submission: 1 June 2027 (opens), 18 June 2027 (closes at 2pm)",
    "Submission: 1 June 2027 (opens at 09:00), 18 June 2027 (closes 17:00 UTC)",
    "Submission deadline: 18 June 2027 (open book)",
    "Submission: 18 June 2027 (closes), 1 June 2027 (opens)",
    "Submission: 1 June 2027 (opening) – 18 June 2027 (closing)",
    "提交日期：2027年6月1日开放，2027年6月18日截止",
    "提交日期：2027年6月1日（开始）至2027年6月18日（截止）",
    "提交时间：2027年6月1日 09:00 开放，2027年6月18日 17:00 截止",
    "开始提交日期：2027年6月1日\n截止日期：2027年6月18日",
    "Extension requests due 1 June 2027. Submit by 18 June 2027.",
    "申请延期截止时间：2027年6月1日，作业截止时间：2027年6月18日。",
  ])("uses only the closing day in %s", (text) => {
    const result = summarize(text);
    expect(result.deadlineCandidates?.map(({ iso }) => iso)).toEqual(["2027-06-18"]);
    expect(result.dueDate.status).toBe("found");
  });

  it("retains the original OCR date and offsets", () => {
    const text = "提 交 日 期：２０２７年６月１日开 放，２０２７年６月１８日截 止";
    const raw = "２０２７年６月１８日";
    const start = text.indexOf(raw);
    expect([...deadlineMatches(text, undefined, true)]).toEqual([
      { start, end: start + raw.length, raw, needsConfirmation: false },
    ]);
  });

  it("leaves competing closing dates for confirmation", () => {
    const result = summarize("Submission: 1 June 2027 (opens), 18 June 2027 (closes) or 19 June 2027");
    expect(result.deadlineCandidates?.map(({ iso }) => iso)).toEqual(["2027-06-18", "2027-06-19"]);
    expect(result.dueDate.status).toBe("missing");
  });
});
