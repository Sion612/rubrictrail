import { expect, test, type Page } from "@playwright/test";

import { openUploadAssignment } from "./workspace-helpers";

async function fictionalOcrImage(page: Page): Promise<Buffer> {
  // Render a real PNG without depending on a second tab's screenshot compositor.
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 900;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("A canvas context is required for the OCR fixture");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111";
    context.font = 'bold 72px Arial, "Microsoft YaHei", sans-serif';
    context.fillText("Assignment title: Fictional OCR Brief", 90, 171);
    context.font = '60px Arial, "Microsoft YaHei", sans-serif';
    const lines = [
      "Deadline: 24 September 2026",
      "Word count: 1500 words",
      "Use APA 7 referencing.",
      "Rubric",
      "分析 | 100%",
    ];
    lines.forEach((line, index) => context.fillText(line, 90, 305 + index * 93));
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64");
}

test("keeps OCR runtime deferred for a text-only intake", async ({ page }) => {
  const appPath = process.env.PLAYWRIGHT_APP_PATH || "/";
  const ocrRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.includes("/ocr/")) ocrRequests.push(url.pathname);
  });

  await page.goto(appPath);
  await openUploadAssignment(page);
  await page.getByTestId("file-input").setInputFiles({
    name: "fictional-brief.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Assignment title: Fictional text brief\nRubric\nAnalysis | 100%"),
  });
  await expect(page.getByTestId("confirm-title")).toHaveValue("Fictional text brief");
  expect(ocrRequests).toEqual([]);
});

test("recognizes a fictional image locally and recovers from a damaged image", async ({
  browserName,
  page,
}, testInfo) => {
  const appPath = process.env.PLAYWRIGHT_APP_PATH || "/";
  const expectedOrigin = new URL(String(testInfo.project.use.baseURL)).origin;
  const unexpectedNetwork: string[] = [];
  const ocrResponses: string[] = [];
  const browserErrors: string[] = [];
  const coreResponses: Promise<{ url: string; status: number }>[] = [];

  // Firefox can omit importScripts() inside the worker from page response
  // events. Check the actual HTTP status in its resource timing entries too.
  if (browserName === "firefox") {
    page.on("worker", (worker) => {
      if (!worker.url().endsWith("/ocr/worker.min.js")) return;
      coreResponses.push(worker.evaluate(() => new Promise<{ url: string; status: number }>((resolve) => {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry instanceof PerformanceResourceTiming && entry.name.includes("/ocr/core/tesseract-core-")) {
              observer.disconnect();
              resolve({ url: entry.name, status: entry.responseStatus });
            }
          }
        });
        observer.observe({ type: "resource", buffered: true });
      })));
    });
  }

  page.on("request", (request) => {
    const url = new URL(request.url());
    if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== expectedOrigin) {
      unexpectedNetwork.push(`${request.method()} ${url.origin}${url.pathname}`);
    }
    if (url.pathname.includes("/api/")) {
      unexpectedNetwork.push(`${request.method()} ${url.origin}${url.pathname}`);
    }
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.includes("/ocr/")) {
      ocrResponses.push(`${response.status()} ${url.pathname}`);
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));

  const image = await fictionalOcrImage(page);
  await page.goto(appPath);
  await openUploadAssignment(page);
  await page.getByTestId("file-input").setInputFiles([
    {
      name: "fictional-ocr-brief.png",
      mimeType: "image/png",
      buffer: image,
    },
    {
      name: "damaged.png",
      mimeType: "image/png",
      buffer: Buffer.from([1, 2, 3, 4]),
    },
  ]);

  await expect(page.getByText(/We read 1 of 2 files\./u)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("damaged.png")).toBeVisible();
  await page.getByRole("button", { name: /Review 1 ready file/u }).click();
  await expect(page.getByTestId("confirm-title")).toHaveValue(
    "Fictional OCR Brief",
  );
  await expect(page.getByTestId("ocr-source-notice")).toContainText("local OCR");
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByTestId("ocr-source-notice")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  await page.getByTestId("check-before-planning").click();
  await expect(page.getByText(/Image text can contain mistakes/u)).toBeVisible();
  await page.getByRole("button", { name: "Review requirements" }).click();
  await expect(page.locator("#review-heading")).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Add a missing requirement" })).toBeVisible();
  await expect(page.getByText("damaged.png")).toHaveCount(0);
  for (const response of await Promise.all(coreResponses)) {
    const url = new URL(response.url);
    expect(url.origin).toBe(expectedOrigin);
    ocrResponses.push(`${response.status} ${url.pathname}`);
  }
  expect(ocrResponses.some((entry) => entry.includes("/ocr/worker.min.js"))).toBe(true);
  expect(ocrResponses.some((entry) => entry.includes("tesseract-core-") && entry.startsWith("200"))).toBe(true);
  expect(ocrResponses.some((entry) => entry.includes("eng.traineddata.gz") && entry.startsWith("200"))).toBe(true);
  expect(ocrResponses.some((entry) => entry.includes("chi_sim.traineddata.gz") && entry.startsWith("200"))).toBe(true);
  expect(ocrResponses.every((entry) => entry.startsWith("200"))).toBe(true);
  expect(unexpectedNetwork).toEqual([]);
  const knownTesseractLanguageDiagnostics =
    /^Warning: Parameter not found: (?:language_model_ngram_on|segsearch_max_char_wh_ratio|language_model_ngram_space_delimited_language|language_model_use_sigmoidal_certainty|language_model_ngram_nonmatch_score|classify_integer_matcher_multiplier|assume_fixed_pitch_char_segment|allow_blob_division)$/u;
  expect(
    browserErrors.filter((message) => !knownTesseractLanguageDiagnostics.test(message)),
  ).toEqual([]);
});
