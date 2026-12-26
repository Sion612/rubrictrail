import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  APP_PATH,
  expectActiveWorkspaceProjectCount,
  expectNoHorizontalOverflow,
  openPasteAssignment,
  openRestoreAssignment,
  openUploadAssignment,
  returnToAssignments,
  workspaceLanguageSwitcher,
} from "./workspace-helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const draft = (page: Page) => page.locator("#review-draft");
const textFile = (name: string, text: string) => ({
  name, mimeType: "text/plain", buffer: Buffer.from(text),
});

async function expectTransient(page: Page, ...markers: string[]) {
  await expectActiveWorkspaceProjectCount(page, 0);
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  for (const marker of markers) expect(stored).not.toContain(marker);
}

test.beforeEach(async ({ page }) => {
  await page.goto(APP_PATH);
  await expect(page.getByRole("heading", { name: "My assignments" })).toBeVisible();
});

test("the empty dashboard opens a fictional draft directly without deciding or saving anything", async ({ page }) => {
  for (const zh of [false, true]) {
    if (zh) await workspaceLanguageSwitcher(page).selectOption("zh-CN");
    const shortcut = button(page, zh ? "核对虚构草稿" : "Try a fictional draft");
    await expect(shortcut).toBeInViewport();
    await shortcut.press("Enter");
    await expect(page.locator("#review-heading")).toBeFocused();
    await expect(page.locator("#review-heading")).toBeInViewport();
    const example = zh ? "流程图" : "process map";
    await expect(draft(page)).toHaveValue(new RegExp(example));
    const checks = page.getByRole("checkbox");
    await expect(checks).toHaveCount(2);
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await expectTransient(page, example);
    await expectNoHorizontalOverflow(page);
    const home = button(page, zh ? "全部作业" : "All assignments");
    if (zh) {
      for (const check of await checks.all()) await check.check();
      await expect(page.getByText("已核对 2 / 2 项")).toBeVisible();
      page.once("dialog", (dialog) => dialog.dismiss());
      await home.click();
      await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
      page.once("dialog", (dialog) => dialog.accept());
    }
    await home.click();
    await expect(shortcut).toBeVisible();
    await expectTransient(page, example);
    await expectNoHorizontalOverflow(page);
  }
  await button(page, "开始检查").click();
  await expect(draft(page)).toHaveValue("");
  await expect(page.locator("#review-source")).toHaveValue("");
});

test("first-use feedback opens a blank public form only on request", async ({ page, context }) => {
  const form = "https://github.com/Sion612/rubrictrail/issues/new?template=first_use.yml";
  const visits: string[] = [];
  // Intercept the new tab's first request before it can reach GitHub.
  await context.route("https://github.com/**", async (route) => {
    const request = route.request();
    visits.push(request.url());
    expect(request.method()).toBe("GET");
    expect(request.headers().referer).toBeUndefined();
    await route.fulfill({ contentType: "text/plain", body: "Feedback form" });
  });
  await page.reload();
  const feedback = page.getByRole("link", { name: "Give feedback on GitHub" });
  await expect(feedback).toHaveAttribute("href", form);
  await expect(feedback).toHaveAccessibleDescription(/GitHub account.*public.*coursework/i);
  await expectNoHorizontalOverflow(page);

  await button(page, "Start check").click();
  const marker = "Fictional private draft 593";
  await draft(page).fill(marker);
  await workspaceLanguageSwitcher(page).selectOption("zh-CN");
  const localized = page.getByRole("link", { name: "在 GitHub 上反馈" });
  await expect(localized).toHaveAccessibleDescription(/GitHub 账号.*公开.*作业/u);
  await expect(localized).toHaveAttribute("rel", "noopener noreferrer");
  await expectNoHorizontalOverflow(page);
  expect(visits).toEqual([]);
  const opened = context.waitForEvent("page");
  await localized.press("Enter");
  const formPage = await opened;
  await expect(formPage).toHaveURL(form);
  expect(visits).toEqual([form]);
  await formPage.close();
  await expect(draft(page)).toHaveValue(marker);
  await expectTransient(page, marker);
});

test("a rubric followed by submission instructions retains all four checks in the export", async ({ page }) => {
  await button(page, "Start check").click();
  await page.locator("#review-source").fill(
    "评分标准：\n流程分析 60%\n改进建议 40%\n\n必须附上访谈记录。\n请至少引用三篇文献。",
  );
  await button(page, "Review requirements").click();
  const checks = page.getByRole("checkbox");
  await expect(checks).toHaveCount(4);
  for (const check of await checks.all()) await check.check();
  await expect(page.getByText("4 of 4 checked")).toBeVisible();
  const download = page.waitForEvent("download");
  await button(page, "Save checklist").click();
  const text = await readFile(await (await download).path(), "utf8");
  expect(text).toContain("[x] 必须附上访谈记录。");
  expect(text).toContain("[x] 请至少引用三篇文献。");
  await expectNoHorizontalOverflow(page);
});

test("a Chinese checklist stays in this tab, locates evidence and exports only review notes", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("A browser origin is required");
  const origin = new URL(baseURL).origin;
  const requests: string[] = [];
  const marker = "private-draft-472";
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.protocol === "blob:" || url.protocol === "data:") return route.continue();
    if (url.origin !== origin || !url.pathname.startsWith(APP_PATH) ||
        url.pathname.includes("/api/") || !["GET", "HEAD"].includes(request.method()) ||
        request.url().includes(marker)) {
      requests.push(request.method() + " " + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await workspaceLanguageSwitcher(page).selectOption("zh-CN");
  await button(page, "开始检查").click();
  await page.getByTestId("review-source-file").setInputFiles([
    textFile("brief-472.txt", "作业要求：\n一、解释流程瓶颈。\n二、比较方案。"),
    textFile("rubric-472.txt", "论证 60％\n表达 40％"),
  ]);
  await expect(page.locator("#review-source")).toHaveValue(/解释流程瓶颈/u);
  await page.getByTestId("review-draft-file").setInputFiles(
    textFile("draft-472.txt", marker + "\n这段论证有示例。\n最后一段。"),
  );
  await expect(draft(page)).toHaveValue(new RegExp(marker));
  await button(page, "核对要求").click();
  await expect(page.locator("#review-heading")).toBeFocused();
  await expect(page.getByText("已核对 0 / 4 项")).toBeVisible();
  await expect(page.locator("#passage-0").getByText("rubric-472.txt")).toBeVisible();
  await button(page, "定位到草稿").click();
  expect(await draft(page).evaluate((element: HTMLTextAreaElement) =>
    element.value.slice(element.selectionStart, element.selectionEnd))).toBe("这段论证有示例。");
  await page.getByRole("textbox", { name: "自查笔记" }).fill("需要核实依据");
  await page.getByRole("checkbox", { name: /论证/u }).check();
  const downloaded = page.waitForEvent("download");
  await button(page, "保存检查清单").click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("rubrictrail-checklist.txt");
  const text = await readFile(await download.path(), "utf8");
  expect(text).toContain("[x] 论证 (60%)");
  expect(text).toContain("需要核实依据");
  expect(text).not.toContain(marker);
  expect(text).not.toContain("这段论证有示例");
  await expectTransient(page, marker, "brief-472", "需要核实依据", "解释流程瓶颈");
  await expectNoHorizontalOverflow(page);
  expect(requests).toEqual([]);
});

test("confirmation and independent check respect a caret placed immediately in each field", async ({ page }) => {
  // Place the caret as soon as the lazy view mounts, before delayed effects.
  // Type without refocusing so a title that steals focus cannot pass.
  async function focusOnMount(selector: string) {
    await page.evaluate((selector) => {
      const observer = new MutationObserver(() => {
        const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
        if (!input) return;
        observer.disconnect();
        input.focus({ preventScroll: true });
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }, selector);
  }
  async function expectFirstInput(selector: string, text: string) {
    const field = page.locator(selector);
    await expect(field).toBeVisible();
    await page.evaluate(() => new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(field).toBeFocused();
    await page.keyboard.insertText(text);
    await expect(field).toHaveValue(text);
  }
  await openUploadAssignment(page);
  await focusOnMount("#confirm-title");
  await page.getByTestId("file-input").setInputFiles(textFile("brief.txt", "Deadline: 18 June 2027\nInclude a chart."));
  await expectFirstInput("#confirm-title", "My report title");
  await focusOnMount("#review-draft");
  await page.getByTestId("check-before-planning").click();
  await expectFirstInput("#review-draft", "My first words");
  await expectTransient(page, "My first words", "My report title");
});

test("cancelling removal protects an unchecked correction after switching languages", async ({ page }) => {
  await button(page, "Start check").click();
  await page.locator("#review-source").fill("Rubric\nAnalysis 60%\nWriting 40%");
  await button(page, "Review requirements").click();
  await button(page, "Edit item").click();
  await page.getByRole("textbox", { name: "Requirement text" }).fill("Process analysis");
  await button(page, "Apply correction").click();
  await expect(page.locator("#requirement-0")).toBeFocused();
  await workspaceLanguageSwitcher(page).selectOption("zh-CN");
  const remove = button(page, "从本次清单中移除「Process analysis」");
  page.once("dialog", (dialog) => dialog.dismiss());
  await remove.click();
  await expect(page.locator("#requirement-0")).toContainText("Process analysis");
  await expect(page.locator("#passage-0")).toContainText("Analysis 60%");
  page.once("dialog", (dialog) => dialog.accept());
  await remove.click();
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await expect(page.locator("#requirement-1")).toBeFocused();
  await expectTransient(page, "Process analysis");
  await expectNoHorizontalOverflow(page);
});

test("a local correction keeps the original, notes and points and only reopens the edited item", async ({ page }) => {
  await openUploadAssignment(page);
  await page.getByTestId("file-input").setInputFiles(
    textFile("points.txt", "Rubric\nF1ow 15 marks\nAnalysis 25 points\nWriting 10 pts"),
  );
  await expect(page.getByTestId("criterion-weight-0")).toHaveValue("");
  await page.getByTestId("check-before-planning").click();
  await draft(page).fill("A private draft about the flow of orders.");
  await button(page, "Review requirements").click();
  const first = page.locator("#requirement-0");
  await expect(first).toContainText("No matching words");
  await expect(first).toContainText("15 marks");
  const note = page.getByRole("textbox", { name: "Your self-check" });
  await note.fill("Verify against diagram");
  await page.getByRole("checkbox", { name: "I reviewed F1ow" }).check();
  const other = page.getByRole("checkbox", { name: "I reviewed Analysis" });
  await other.check();
  const editor = page.getByRole("dialog", { name: "Edit checklist item" });
  const field = editor.getByRole("textbox", { name: "Requirement text" });
  await button(page, "Edit item").click();
  await expect(field).toBeFocused();
  await field.fill("Replaced by mistake");
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(page.getByRole("checkbox", { name: "I reviewed F1ow" })).toBeChecked();
  await button(page, "Edit item").click();
  await expect(field).toHaveValue("F1ow");
  await field.fill("    ");
  await button(page, "Apply correction").click();
  await expect(field).toBeFocused();
  await expect(editor.getByRole("alert")).toBeVisible();
  await field.fill("Flow");
  await expectNoHorizontalOverflow(page);
  await button(page, "Apply correction").click();
  await expect(editor).toBeHidden();
  await expect(first).toBeFocused();
  await expect(first).toContainText("Possible match");
  await expect(page.getByRole("checkbox", { name: "I reviewed Flow", exact: true })).not.toBeChecked();
  await expect(other).toBeChecked();
  await expect(note).toHaveValue("Verify against diagram");
  await expect(page.locator("#passage-0")).toContainText("F1ow 15 marks");
  await expect(page.locator("#review-source")).toHaveValue(/F1ow/u);
  const downloaded = page.waitForEvent("download");
  await button(page, "Save checklist").click();
  const text = await readFile(await (await downloaded).path(), "utf8");
  expect(text).toContain("[ ] Flow (15 marks)");
  expect(text).toContain("Edited in this checklist");
  expect(text).toContain("[x] Analysis (25 points)");
  expect(text).toContain("[ ] Writing (10 pts)");
  expect(text).toContain("Verify against diagram");
  expect(text).not.toMatch(/private draft|Replaced by mistake|%/u);
  await button(page, "Edit item").click();
  await button(page, "Restore original text").click();
  await expect(field).toHaveValue("F1ow");
  await button(page, "Apply correction").click();
  await expect(first).toContainText("No matching words");
  await expect(first).not.toContainText("Edited in this checklist");
  await expect(note).toHaveValue("Verify against diagram");
  await expectTransient(page, "private draft", "Verify against diagram", "F1ow");
  await expectNoHorizontalOverflow(page);
});

test("failed file selections keep the explanation and retry control together", async ({ page }, testInfo) => {
  if (testInfo.project.name.startsWith("mobile")) await page.setViewportSize({ width: 390, height: 740 });
  await button(page, "Start check").click();
  const upload = button(page, "Upload files");
  const alert = page.locator('section[aria-labelledby="check-title"]').getByRole("alert");
  const files = Array.from({ length: 11 }, (_, i) => textFile(`part-${i}.txt`, "Explain the findings."));
  for (let attempt = 0; attempt < 2; attempt++) {
    const selection = page.waitForEvent("filechooser");
    await upload.click();
    await (await selection).setFiles(files);
    await expect(alert).toContainText("more than 10 files");
    await expect(alert).toBeInViewport();
    await expect(upload).toBeFocused();
    await expect(upload).toHaveAccessibleDescription(/more than 10 files/);
  }

  await page.getByTestId("review-source-file").setInputFiles(textFile("brief.txt", "Explain the findings."));
  await expect(alert).toBeHidden();
  await draft(page).fill("Keep this draft");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("review-draft-file").setInputFiles(textFile("long.txt", "x".repeat(100_001)));
  await expect(alert).toContainText("100,000");
  await expect(alert).toBeInViewport();
  await expect(button(page, "Upload draft")).toBeFocused();
  await expect(draft(page)).toHaveValue("Keep this draft");
  await expectNoHorizontalOverflow(page);
  await button(page, "Review requirements").click();
  await expect(page.locator("#review-heading")).toBeVisible();
});

test("a damaged file can be excluded explicitly without losing the draft or earlier notes", async ({ page }) => {
  await button(page, "Start check").click();
  const source = page.locator("#review-source");
  await source.fill("Explain the earlier findings.");
  await draft(page).fill("Keep this draft");
  await button(page, "Review requirements").click();
  await page.getByRole("textbox", { name: "Your self-check" }).fill("Keep this note");
  const files = [
    textFile("updated.txt", "Requirements: 1. Compare delays. 2. Include a chart."),
    { name: "incomplete.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from("damaged") },
  ];
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("review-source-file").setInputFiles(files);
  await expect(page.getByText(/Not included.*incomplete\.docx/)).toBeVisible();
  await button(page, "Keep current text").click();
  await expect(source).toHaveValue("Explain the earlier findings.");
  await expect(page.getByRole("textbox", { name: "Your self-check" })).toHaveValue("Keep this note");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("review-source-file").setInputFiles(files);
  await button(page, "Review 1 ready file").click();
  await expect(draft(page)).toHaveValue("Keep this draft");
  await expect(page.locator("#review-heading")).toBeHidden();
  page.once("dialog", (dialog) => dialog.dismiss());
  await button(page, "Refresh checklist").click();
  await button(page, "Restore previous brief").click();
  await expect(page.getByRole("textbox", { name: "Your self-check" })).toHaveValue("Keep this note");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("review-source-file").setInputFiles(files);
  await button(page, "Review 1 ready file").click();
  page.once("dialog", (dialog) => dialog.accept());
  await button(page, "Refresh checklist").click();
  await expect(page.getByText(/Files left out of this check · 1/)).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await expectTransient(page, "Keep this draft", "Keep this note", "updated.txt");
  await expectNoHorizontalOverflow(page);
});

test("a conflicting deadline can be selected, then checked without completing a project", async ({ page }) => {
  await openPasteAssignment(page);
  await page.getByTestId("pasted-assignment-brief").fill(
    "Draft due: 2 June 2027 at 09:30\nFinal deadline: 18 June 2027, 16:00 BST\nInclude a short map.",
  );
  await page.getByTestId("pasted-assignment-rubric").fill("Process map 55%\nStructure 45%");
  await page.locator(".paste-intake button[type=submit]").click();
  await expect(page.getByTestId("confirm-deadline")).toHaveValue("");
  await button(page, "Use 2027-06-18").click();
  await expect(page.getByTestId("confirm-deadline")).toHaveValue("2027-06-18");
  await page.getByTestId("criterion-name-0").fill("Customer map");
  await page.getByTestId("check-before-planning").click();
  await expect(page.locator("#review-source")).toHaveValue(/Customer map/u);
  await draft(page).fill("An unfinished customer map.");
  await button(page, "Review requirements").click();
  await expect(page.getByText("Date in your form · 2027-06-18")).toBeVisible();
  await expect(page.getByText(/16:00 BST/)).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Customer map/ })).not.toBeChecked();
  page.once("dialog", (dialog) => dialog.dismiss());
  await button(page, "All assignments").click();
  await expect(draft(page)).toHaveValue("An unfinished customer map.");
  page.once("dialog", (dialog) => dialog.accept());
  await button(page, "Back to assignment details").click();
  await expect(page.getByTestId("check-before-planning")).toBeFocused();
  await expect(page.getByTestId("criterion-name-0")).toHaveValue("Customer map");
  await expect(page.getByTestId("confirm-deadline")).toHaveValue("2027-06-18");
  await button(page, "Check draft now").click();
  await expect(page.locator("#review-source")).toHaveValue(/Customer map/u);
  await button(page, "Back to assignment details").click();
  await expect(button(page, "Check draft now")).toBeFocused();
  await page.getByTestId("create-project").click();
  await expect(page.getByTestId("confirm-errors")).toBeFocused();
  await page.locator(".confirm-errors button").click();
  await expect(draft(page)).toHaveValue("");
  page.once("dialog", (dialog) => dialog.dismiss());
  await button(page, "RubricTrail").click();
  await expect(page.locator("#review-source")).toHaveValue(/Customer map/u);
  await button(page, "Back to assignment details").click();
  await expect(page.locator(".confirm-errors button")).toBeFocused();
  page.once("dialog", (dialog) => dialog.dismiss());
  await button(page, "Edit pasted text").click();
  await expect(page.getByTestId("criterion-name-0")).toHaveValue("Customer map");
  page.once("dialog", (dialog) => dialog.accept());
  await returnToAssignments(page);
  await expectTransient(page, "Customer map", "An unfinished");
});

test("the whole file target opens once and DOCX table rows can be reviewed without a plan", async ({ page }) => {
  await openUploadAssignment(page);
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("upload-zone").click({ position: { x: 12, y: 20 } });
  await (await chooser).setFiles(resolve(__dirname, "../fixtures/docx/fictional-paragraph-table.docx"));
  await page.getByTestId("check-before-planning").click();
  await expect(page.locator("#review-source")).toHaveValue(/Table Analysis/u);
  await draft(page).fill("My table analysis includes three examples.");
  await button(page, "Review requirements").click();
  await expect(page.getByText("Table Analysis | 60%")).toBeVisible();
  await expect(page.locator("#passage-0").getByText("fictional-paragraph-table.docx", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "I reviewed Table Analysis" }).check();
  await draft(page).fill("New text");
  await expect(page.locator("#review-heading")).toBeHidden();
  await button(page, "Refresh checklist").click();
  await expect(page.getByRole("checkbox", { name: "I reviewed Table Analysis" })).not.toBeChecked();
  await expectTransient(page, "Table Analysis", "My table analysis", "New text");
  await expectNoHorizontalOverflow(page);
});

test("an unrecognised brief can be supplemented and a distant draft match leads back to the right row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 744 });
  const create = button(page, "Create first assignment");
  await create.click();
  const upload = button(page, "Upload assignment files");
  await expect(upload).toBeFocused();
  await expect(button(page, "New assignment")).toHaveAttribute("aria-expanded", "false");
  const firstChoice = await upload.boundingBox();
  const opener = await create.boundingBox();
  if (!firstChoice || !opener) throw new Error("Expected visible creation controls");
  expect(firstChoice.y).toBeGreaterThan(opener.y);
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
  await create.click();
  await upload.click();
  await page.getByTestId("file-input").setInputFiles(textFile("summary.txt", "Deadline: 21 June 2027\nWord limit: 500 words"));
  await page.getByTestId("check-before-planning").click();
  await page.locator("#review-source").fill("Data provenance\nDescribe the benchmarking approach");
  await draft(page).fill("Filler.\n".repeat(390) + "We show benchmarking data.\nEnd.");
  await button(page, "Review requirements").click();
  await expect(page.getByText("Deadline: 21 June 2027")).toBeVisible();
  const target = page.locator("#requirement-1");
  await target.click();
  await button(page, "Locate in draft").click();
  await expect(draft(page)).toBeFocused();
  expect(await draft(page).evaluate((element: HTMLTextAreaElement) =>
    element.value.slice(element.selectionStart, element.selectionEnd))).toBe("We show benchmarking data.");
  await expect.poll(() => draft(page).evaluate((element) => element.scrollTop / element.scrollHeight))
    .toBeGreaterThan(0.9);
  await button(page, "Back to checklist").click();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expectTransient(page, "benchmarking", "Data provenance");
  await expectNoHorizontalOverflow(page);
});

test("sample, restore, project steps and workspace operations remain reachable at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openRestoreAssignment(page);
  await expect(page.getByTestId("backup-file-input")).toBeFocused();
  await expect(button(page, "Open a project backup")).toBeInViewport();
  await returnToAssignments(page);
  await button(page, "Try a sample").click();
  const sample = page.getByTestId("try-sample");
  await expect(sample).toBeFocused();
  await expect(sample).toBeInViewport();
  await sample.click();
  await expectActiveWorkspaceProjectCount(page, 1);
  const steps = page.locator(".mobile-workflow button");
  await expect(steps).toHaveCount(5);
  for (const step of await steps.all()) {
    await expect(step).toBeInViewport({ ratio: 1 });
    await step.click();
    await expect(step).toHaveAttribute("aria-current", "step");
    await expectNoHorizontalOverflow(page);
  }
  await page.locator("details.project-backup-menu summary").click();
  const popup = page.locator(".project-backup-popover");
  await expect(popup).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await returnToAssignments(page);
  await expect(button(page, "Start check")).toBeInViewport();
  await expect(button(page, "Try a fictional draft")).toHaveCount(0);
  await button(page, "Start check").click();
  await expect(page.locator("#check-title")).toBeFocused();
  await returnToAssignments(page);
  await expectActiveWorkspaceProjectCount(page, 1);
});
