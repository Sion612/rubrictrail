import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ASSIGNMENT_EVIDENCE_EXCERPT_MAX_CHARACTERS,
  ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS,
  ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES,
  ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS,
  ASSIGNMENT_FILE_MAX_BYTES,
  ASSIGNMENT_FILE_MAX_COUNT,
  ASSIGNMENT_FILES_MAX_TOTAL_BYTES,
  ASSIGNMENT_IMAGE_MAX_DIMENSION,
  ASSIGNMENT_IMAGE_MAX_PIXELS,
  ASSIGNMENT_PDF_MAX_PAGES,
  ASSIGNMENT_PDFS_MAX_TOTAL_PAGES,
  AssignmentFileBatchParseError,
  AssignmentFileParseError,
  buildUploadedAssignmentSummary,
  parseAssignmentFiles,
  parseAssignmentFilesWithRecovery,
  type AssignmentImageOcrAdapter,
} from "./parse-assignment-files";

const parserMocks = vi.hoisted(() => ({
  readDocx: vi.fn(),
  getDocument: vi.fn(),
}));

vi.mock("mammoth", () => ({
  convertToHtml: async (input: unknown, options: { transformDocument: (doc: unknown) => unknown }) => {
    const result = await parserMocks.readDocx(input);
    options.transformDocument({ type: "document", children: [{ type: "text", value: result.value }] });
    return { value: "" };
  },
}));

vi.mock("pdfjs-dist", () => ({
  getDocument: parserMocks.getDocument,
  GlobalWorkerOptions: { workerSrc: "test-worker" },
}));

function makeFile(
  content: BlobPart,
  name: string,
  type = "text/plain",
): File {
  const blob = new Blob([content], { type });
  return Object.assign(blob, { name, lastModified: 0 }) as File;
}

function expectErrorCode(code: AssignmentFileParseError["code"]) {
  return (error: unknown): boolean => {
    expect(error).toBeInstanceOf(AssignmentFileParseError);
    expect((error as AssignmentFileParseError).code).toBe(code);
    return true;
  };
}

function makeLineText(lineCount: number): string {
  return "x\n".repeat(lineCount);
}

function makeWordText(wordCount: number): string {
  return "x ".repeat(wordCount);
}

function retainedLineCount(text: string): number {
  if (!text) return 0;
  let lineCount = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) lineCount += 1;
  }
  return lineCount;
}

function makePdfDocument(
  pageCount: number,
  options: {
    destroyError?: Error;
    pageText?: (pageNumber: number) => string | null;
  } = {},
) {
  const destroy = options.destroyError
    ? vi.fn().mockRejectedValue(options.destroyError)
    : vi.fn();
  const getPage = vi.fn().mockImplementation(async (pageNumber: number) => {
    const text = options.pageText
      ? options.pageText(pageNumber)
      : `Page ${pageNumber}`;
    return {
      getTextContent: vi.fn().mockResolvedValue({
        items: text === null ? [] : [{ str: text, hasEOL: false }],
      }),
    };
  });
  return {
    document: { numPages: pageCount, getPage, destroy },
    destroy,
    getPage,
  };
}

function makeImageFile(name: string, type: string): File {
  return makeFile(new Uint8Array([1, 2, 3, 4]), name, type);
}

function makeOcrAdapter(options: {
  dimensions?: { width: number; height: number };
  inspectError?: Error;
  createError?: Error;
  terminateError?: Error;
  textByName?: Record<string, string>;
}) {
  const inspect = options.inspectError
    ? vi.fn().mockRejectedValue(options.inspectError)
    : vi.fn().mockResolvedValue(options.dimensions ?? { width: 1200, height: 900 });
  const recognize = vi.fn().mockImplementation(async (
    file: File,
    onProgress: (progress: number) => void,
  ) => {
    onProgress(0.5);
    return options.textByName?.[file.name] ?? "Assignment title: OCR brief";
  });
  const terminate = options.terminateError
    ? vi.fn().mockRejectedValue(options.terminateError)
    : vi.fn();
  const createSession = options.createError
    ? vi.fn().mockRejectedValue(options.createError)
    : vi.fn().mockResolvedValue({ recognize, terminate });
  const adapter: AssignmentImageOcrAdapter = { inspect, createSession };
  return { adapter, inspect, createSession, recognize, terminate };
}

describe("parseAssignmentFiles", () => {
  beforeEach(() => {
    parserMocks.readDocx.mockReset();
    parserMocks.getDocument.mockReset();
  });

  it("merges multiple TXT files in order and preserves source offsets", async () => {
    const first = makeFile("Assignment title: Queue Improvement\r\nWord count: 2,000 words", "brief.txt");
    const second = makeFile("Rubric\nProblem diagnosis — 100%", "rubric.txt");

    const result = await parseAssignmentFiles([first, second]);

    expect(result.text).toBe(
      "Assignment title: Queue Improvement\nWord count: 2,000 words\n\nRubric\nProblem diagnosis — 100%",
    );
    expect(result.sources).toHaveLength(2);
    expect(result.sources[0]).toMatchObject({
      id: "source-1",
      fileName: "brief.txt",
      kind: "txt",
      startOffset: 0,
    });
    expect(result.sources[0].endOffset).toBe(result.sources[0].text.length);
    expect(result.sources[1].startOffset).toBe(result.sources[0].endOffset + 2);
    expect(result.totalBytes).toBe(first.size + second.size);
    expect(parserMocks.readDocx).not.toHaveBeenCalled();
    expect(parserMocks.getDocument).not.toHaveBeenCalled();
  });

  it("decodes valid ASCII, multibyte and BOM-prefixed UTF-8 text", async () => {
    const ascii = makeFile("Assignment title: Plain text", "ascii.txt");
    const multibyte = makeFile("Rubric\n分析 — café ✅", "multibyte.txt");
    const withBom = makeFile(
      new Uint8Array([0xef, 0xbb, 0xbf, 0x44, 0x75, 0x65]),
      "bom.txt",
    );

    const result = await parseAssignmentFiles([ascii, multibyte, withBom]);

    expect(result.text).toBe(
      "Assignment title: Plain text\n\nRubric\n分析 — café ✅\n\nDue",
    );
    expect(result.text).not.toContain("�");
  });

  it.each([
    { name: "invalid continuation", bytes: [0x41, 0x80, 0x42] },
    { name: "invalid continuation sequence", bytes: [0x41, 0xc3, 0x28, 0x42] },
    { name: "truncated multibyte sequence", bytes: [0x41, 0xe2, 0x82] },
    { name: "overlong sequence", bytes: [0x41, 0xc0, 0xaf, 0x42] },
  ])("rejects $name with a stable encoding code", async ({ bytes }) => {
    const file = makeFile(new Uint8Array(bytes), "invalid-encoding.txt");

    await expect(parseAssignmentFiles([file])).rejects.toSatisfy(
      (error: unknown) => {
        expect(error).toBeInstanceOf(AssignmentFileParseError);
        expect(error).toMatchObject({
          code: "INVALID_TEXT_ENCODING",
          fileName: "invalid-encoding.txt",
        });
        expect((error as Error).message).toContain("valid UTF-8");
        return true;
      },
    );
  });

  it("does not misreport a TXT read failure as invalid encoding", async () => {
    const file = makeFile("Readable", "unreadable.txt");
    vi.spyOn(file, "arrayBuffer").mockRejectedValue(new Error("read failed"));

    await expect(parseAssignmentFiles([file])).rejects.toSatisfy(
      expectErrorCode("CORRUPT_DOCUMENT"),
    );
  });

  it("rejects an unsupported file type with a stable code", async () => {
    const file = makeFile("legacy", "brief.doc", "application/msword");

    await expect(parseAssignmentFiles([file])).rejects.toSatisfy(
      expectErrorCode("UNSUPPORTED_FILE_TYPE"),
    );
  });

  it("enforces the 10 MB limit per file before parsing", async () => {
    const file = makeFile("x", "large.txt");
    Object.defineProperty(file, "size", {
      configurable: true,
      value: ASSIGNMENT_FILE_MAX_BYTES + 1,
    });

    await expect(parseAssignmentFiles([file])).rejects.toSatisfy(
      expectErrorCode("FILE_TOO_LARGE"),
    );
  });

  it("rejects more than the maximum file count before parsing", async () => {
    const files = Array.from(
      { length: ASSIGNMENT_FILE_MAX_COUNT + 1 },
      (_, index) => makeFile(`Brief ${index + 1}`, `brief-${index + 1}.txt`),
    );

    await expect(parseAssignmentFiles(files)).rejects.toSatisfy(
      expectErrorCode("TOO_MANY_FILES"),
    );
    expect(parserMocks.readDocx).not.toHaveBeenCalled();
    expect(parserMocks.getDocument).not.toHaveBeenCalled();
  });

  it("rejects a selection over the combined size limit before parsing", async () => {
    const files = [
      makeFile("first", "first.txt"),
      makeFile("second", "second.txt"),
      makeFile("third", "third.txt"),
    ];
    const sizes = [
      ASSIGNMENT_FILE_MAX_BYTES,
      ASSIGNMENT_FILE_MAX_BYTES,
      ASSIGNMENT_FILES_MAX_TOTAL_BYTES - ASSIGNMENT_FILE_MAX_BYTES * 2 + 1,
    ];
    files.forEach((file, index) => {
      Object.defineProperty(file, "size", {
        configurable: true,
        value: sizes[index],
      });
    });

    await expect(parseAssignmentFiles(files)).rejects.toSatisfy(
      expectErrorCode("TOTAL_FILE_SIZE_TOO_LARGE"),
    );
    expect(parserMocks.readDocx).not.toHaveBeenCalled();
    expect(parserMocks.getDocument).not.toHaveBeenCalled();
  });

  it("caps cumulative extracted text across files", async () => {
    const firstLength = Math.floor(
      ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS / 2,
    );
    parserMocks.readDocx
      .mockResolvedValueOnce({ value: "a".repeat(firstLength) })
      .mockResolvedValueOnce({
        value: "b".repeat(
          ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS - firstLength,
        ),
      });
    const files = [
      makeFile(
        "mock-docx-1",
        "first.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
      makeFile(
        "mock-docx-2",
        "second.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ];

    await expect(parseAssignmentFiles(files)).rejects.toSatisfy(
      expectErrorCode("EXTRACTED_TEXT_TOO_LARGE"),
    );
    expect(parserMocks.readDocx).toHaveBeenCalledTimes(2);
  });

  it("accepts the exact extracted-character limit and rejects one more", async () => {
    const accepted = await parseAssignmentFiles([
      makeFile(
        "x".repeat(ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS),
        "exact-characters.txt",
      ),
    ]);

    expect(accepted.text).toHaveLength(
      ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS,
    );
    expect(accepted.wordCount).toBe(1);

    await expect(
      parseAssignmentFiles([
        makeFile(
          "x".repeat(ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS + 1),
          "too-many-characters.txt",
        ),
      ]),
    ).rejects.toSatisfy(expectErrorCode("EXTRACTED_TEXT_TOO_LARGE"));
  });

  it("bounds retained lines without changing word-count semantics", async () => {
    const accepted = await parseAssignmentFiles([
      makeFile(
        makeLineText(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES),
        "exact-lines.txt",
      ),
    ]);

    expect(accepted.sources[0].wordCount).toBe(
      ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES,
    );
    expect(accepted.wordCount).toBe(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES);

    await expect(
      parseAssignmentFiles([
        makeFile(
          makeLineText(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES + 1),
          "too-many-lines.txt",
        ),
      ]),
    ).rejects.toSatisfy(expectErrorCode("EXTRACTED_TEXT_TOO_MANY_LINES"));
  });

  it("bounds words with Unicode whitespace and no split-sized token array", async () => {
    const unicode = await parseAssignmentFiles([
      makeFile("one\ttwo\nthree\u00a0four\u2028five", "unicode-words.txt"),
    ]);
    expect(unicode.sources[0].wordCount).toBe(5);
    expect(unicode.wordCount).toBe(5);

    const accepted = await parseAssignmentFiles([
      makeFile(
        makeWordText(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS),
        "exact-words.txt",
      ),
    ]);
    expect(accepted.sources[0].wordCount).toBe(
      ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS,
    );
    expect(accepted.wordCount).toBe(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS);

    await expect(
      parseAssignmentFiles([
        makeFile(
          makeWordText(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS + 1),
          "too-many-words.txt",
        ),
      ]),
    ).rejects.toSatisfy(expectErrorCode("EXTRACTED_TEXT_TOO_MANY_WORDS"));
  });

  it("counts merged line separators and source words at exact batch boundaries", async () => {
    const firstLineCount = Math.floor(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES / 2);
    const secondLineCount =
      ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES - firstLineCount - 1;
    const exactLines = await parseAssignmentFiles([
      makeFile(makeLineText(firstLineCount), "first-lines.txt"),
      makeFile(makeLineText(secondLineCount), "second-lines.txt"),
    ]);
    expect(retainedLineCount(exactLines.text)).toBe(
      ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES,
    );

    await expect(
      parseAssignmentFiles([
        makeFile(makeLineText(firstLineCount), "first-lines.txt"),
        makeFile(makeLineText(secondLineCount + 1), "second-lines.txt"),
      ]),
    ).rejects.toSatisfy(expectErrorCode("EXTRACTED_TEXT_TOO_MANY_LINES"));

    const firstWordCount = Math.floor(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS / 2);
    const secondWordCount =
      ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS - firstWordCount;
    const exactWords = await parseAssignmentFiles([
      makeFile(makeWordText(firstWordCount), "first-words.txt"),
      makeFile(makeWordText(secondWordCount), "second-words.txt"),
    ]);
    expect(exactWords.wordCount).toBe(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS);

    await expect(
      parseAssignmentFiles([
        makeFile(makeWordText(firstWordCount), "first-words.txt"),
        makeFile(makeWordText(secondWordCount + 1), "second-words.txt"),
      ]),
    ).rejects.toSatisfy(expectErrorCode("EXTRACTED_TEXT_TOO_MANY_WORDS"));
  });

  it("rejects an empty or whitespace-only text file", async () => {
    const file = makeFile("  \n\t ", "empty.txt");

    await expect(parseAssignmentFiles([file])).rejects.toSatisfy(
      expectErrorCode("EMPTY_FILE"),
    );
  });

  it("loads mammoth only for DOCX and extracts raw text", async () => {
    parserMocks.readDocx.mockResolvedValue({
      value: "Operations Management\n\nDue date: 22 July 2026",
    });
    const file = makeFile(
      "mock-docx",
      "brief.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );

    const result = await parseAssignmentFiles([file]);

    expect(parserMocks.readDocx).toHaveBeenCalledOnce();
    expect(result.sources[0]).toMatchObject({ kind: "docx", pageCount: null });
    expect(result.text).toContain("Due date: 22 July 2026");
  });

  it("maps a broken DOCX to CORRUPT_DOCUMENT", async () => {
    parserMocks.readDocx.mockRejectedValue(new Error("invalid zip"));
    const file = makeFile(
      "broken",
      "brief.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );

    await expect(parseAssignmentFiles([file])).rejects.toSatisfy(
      expectErrorCode("CORRUPT_DOCUMENT"),
    );
  });

  it("extracts PDF pages and records their merged offsets", async () => {
    const destroy = vi.fn();
    parserMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 2,
        getPage: vi
          .fn()
          .mockResolvedValueOnce({
            getTextContent: vi.fn().mockResolvedValue({
              items: [
                { str: "Assignment brief", hasEOL: true },
                { str: "Analyse the queue", hasEOL: false },
              ],
            }),
          })
          .mockResolvedValueOnce({
            getTextContent: vi.fn().mockResolvedValue({
              items: [{ str: "Rubric 100%", hasEOL: false }],
            }),
          }),
        destroy,
      }),
    });
    const file = makeFile("mock-pdf", "brief.pdf", "application/pdf");

    const result = await parseAssignmentFiles([file]);

    expect(result.sources[0].pageCount).toBe(2);
    expect(result.sources[0].pages).toHaveLength(2);
    expect(result.sources[0].pages[0].startOffset).toBe(0);
    expect(result.sources[0].pages[1].startOffset).toBeGreaterThan(
      result.sources[0].pages[0].endOffset,
    );
    expect(result.text).toContain("Analyse the queue");
    expect(destroy).toHaveBeenCalledOnce();
  });

  it.each([
    ["评分标准", "评分项   权重   核对重点", "数据分析", "表达", "有事实依据", "格式清晰"],
    ["Marking criteria", "Criterion   Weight (%)   Description", "Critical analysis", "Style", "Cite the data", "Be clear"],
  ])("reads a flattened %s table only under the explicit PDF header on that page", async (
    section, header, first, second, description, other,
  ) => {
    const pdf = makePdfDocument(3, {
      pageText: (page) => [
        "Deadline: 18 June 2027 16:00 BST\n" + section + "\nExample   20%   Sample only",
        [section, header, first + "   65%   " + description, second + "   35%   " + other,
          "Responses   50%   of students", "优秀   80–100%   等级说明", "扣分   10%   每天"].join("\n"),
        "Appendix figure   75%   Illustrative result",
      ][page - 1],
    });
    parserMocks.getDocument.mockReturnValueOnce({ promise: Promise.resolve(pdf.document) });
    const parsed = await parseAssignmentFiles([makeFile("pdf", "marking.pdf", "application/pdf")]);
    const summary = buildUploadedAssignmentSummary(parsed);
    expect(summary.dueDate.evidence?.page).toBe(1);
    expect(summary.rubric.criteria.map((item) => [item.name, item.weight]))
      .toEqual([[first, 65], [second, 35]]);
    for (const { evidence } of summary.rubric.criteria) {
      expect(evidence).toMatchObject({ page: 2, fileName: "marking.pdf", origin: "extracted" });
      expect(parsed.text.slice(evidence.startOffset, evidence.endOffset)).toBe(evidence.excerpt);
    }
    expect(summary.rubric.criteria[0].evidence.excerpt).toContain(description);
  });

  it("attributes retained rubric evidence to real PDF pages across an empty page and source-id gap", async () => {
    const pdf = makePdfDocument(3, {
      pageText: (pageNumber) => {
        if (pageNumber === 1) {
          return [
            "Assignment title: Fictional Traceability Report",
            "Rubric",
            "Criterion A | 50%",
          ].join("\n");
        }
        if (pageNumber === 2) return null;
        return "Criterion B | 50%";
      },
    });
    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.resolve(pdf.document),
    });

    const result = await parseAssignmentFilesWithRecovery([
      makeFile("", "omitted-empty.txt"),
      makeFile("fictional-pdf", "fictional-rubric.pdf", "application/pdf"),
      makeFile("Supporting appendix", "appendix.txt"),
    ]);
    const summary = buildUploadedAssignmentSummary(result.parsed);

    expect(result.parsed.sources.map((source) => source.id)).toEqual([
      "source-2",
      "source-3",
    ]);
    expect(result.parsed.sources[0]).toMatchObject({
      id: "source-2",
      fileName: "fictional-rubric.pdf",
      pageCount: 3,
    });
    expect(result.parsed.sources[0].pages).toEqual([
      expect.objectContaining({ pageNumber: 1 }),
      expect.objectContaining({ pageNumber: 2, text: "" }),
      expect.objectContaining({ pageNumber: 3 }),
    ]);
    expect(summary.rubric.criteria).toEqual([
      expect.objectContaining({
        name: "Criterion A",
        evidence: expect.objectContaining({ sourceId: "source-2", page: 1 }),
      }),
      expect.objectContaining({
        name: "Criterion B",
        evidence: expect.objectContaining({ sourceId: "source-2", page: 3 }),
      }),
    ]);
    expect(pdf.getPage).toHaveBeenCalledTimes(3);
    expect(pdf.destroy).toHaveBeenCalledOnce();
  });

  it("accepts a 200-page PDF and rejects 201 pages before reading page one", async () => {
    const acceptedDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES);
    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.resolve(acceptedDocument.document),
    });

    const accepted = await parseAssignmentFiles([
      makeFile("pdf", "exact-pages.pdf", "application/pdf"),
    ]);

    expect(accepted.sources[0].pageCount).toBe(ASSIGNMENT_PDF_MAX_PAGES);
    expect(acceptedDocument.getPage).toHaveBeenCalledTimes(
      ASSIGNMENT_PDF_MAX_PAGES,
    );
    expect(acceptedDocument.destroy).toHaveBeenCalledOnce();

    const oversizedDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES + 1);
    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.resolve(oversizedDocument.document),
    });

    await expect(
      parseAssignmentFiles([
        makeFile("pdf", "too-many-pages.pdf", "application/pdf"),
      ]),
    ).rejects.toSatisfy(expectErrorCode("PDF_TOO_MANY_PAGES"));
    expect(oversizedDocument.getPage).not.toHaveBeenCalled();
    expect(oversizedDocument.destroy).toHaveBeenCalledOnce();
  });

  it.each([
    {
      code: "EXTRACTED_TEXT_TOO_LARGE" as const,
      firstPageText: "x".repeat(
        ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS + 1,
      ),
      name: "character",
    },
    {
      code: "EXTRACTED_TEXT_TOO_MANY_LINES" as const,
      firstPageText: makeLineText(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES + 1),
      name: "line",
    },
    {
      code: "EXTRACTED_TEXT_TOO_MANY_WORDS" as const,
      firstPageText: makeWordText(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS + 1),
      name: "word",
    },
  ])(
    "stops after the first PDF page exceeds the $name budget",
    async ({ code, firstPageText }) => {
      const document = makePdfDocument(2, {
        pageText: (pageNumber) =>
          pageNumber === 1 ? firstPageText : "This page must not be read.",
      });
      parserMocks.getDocument.mockReturnValueOnce({
        promise: Promise.resolve(document.document),
      });

      await expect(
        parseAssignmentFiles([
          makeFile("pdf", "resource-heavy.pdf", "application/pdf"),
        ]),
      ).rejects.toSatisfy(expectErrorCode(code));
      expect(document.getPage).toHaveBeenCalledTimes(1);
      expect(document.getPage).toHaveBeenLastCalledWith(1);
      expect(document.destroy).toHaveBeenCalledOnce();
    },
  );

  it("does not charge empty PDF pages against text line or word budgets", async () => {
    const exactText = "x x\n".repeat(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES);
    const document = makePdfDocument(2, {
      pageText: (pageNumber) => (pageNumber === 1 ? null : exactText),
    });
    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.resolve(document.document),
    });

    const result = await parseAssignmentFiles([
      makeFile("pdf", "empty-first-page.pdf", "application/pdf"),
    ]);

    expect(result.wordCount).toBe(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS);
    expect(retainedLineCount(result.text)).toBe(
      ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES,
    );
    expect(result.sources[0].pages[0]).toMatchObject({
      startOffset: 0,
      endOffset: 0,
      text: "",
    });
    expect(result.sources[0].pages[1].startOffset).toBe(0);
  });

  it("keeps PDF cleanup best-effort after success and stable page-limit errors", async () => {
    const successfulDocument = makePdfDocument(1, {
      destroyError: new Error("cleanup failed"),
    });
    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.resolve(successfulDocument.document),
    });

    const result = await parseAssignmentFiles([
      makeFile("pdf", "readable.pdf", "application/pdf"),
    ]);
    expect(result.sources[0].pageCount).toBe(1);
    expect(successfulDocument.destroy).toHaveBeenCalledOnce();

    const oversizedDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES + 1, {
      destroyError: new Error("cleanup failed"),
    });
    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.resolve(oversizedDocument.document),
    });

    await expect(
      parseAssignmentFiles([
        makeFile("pdf", "oversized.pdf", "application/pdf"),
      ]),
    ).rejects.toSatisfy(expectErrorCode("PDF_TOO_MANY_PAGES"));
    expect(oversizedDocument.getPage).not.toHaveBeenCalled();
    expect(oversizedDocument.destroy).toHaveBeenCalledOnce();
  });

  it("rejects a 401st accepted PDF page before reading it and destroys every document", async () => {
    const firstDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES);
    const secondDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES);
    const lastDocument = makePdfDocument(
      ASSIGNMENT_PDFS_MAX_TOTAL_PAGES - ASSIGNMENT_PDF_MAX_PAGES * 2 + 1,
    );
    for (const candidate of [
      firstDocument,
      secondDocument,
      lastDocument,
    ]) {
      parserMocks.getDocument.mockReturnValueOnce({
        promise: Promise.resolve(candidate.document),
      });
    }

    await expect(
      parseAssignmentFiles([
        makeFile("pdf", "first.pdf", "application/pdf"),
        makeFile("pdf", "second.pdf", "application/pdf"),
        makeFile("pdf", "last.pdf", "application/pdf"),
      ]),
    ).rejects.toSatisfy(expectErrorCode("TOTAL_PDF_PAGES_TOO_LARGE"));

    expect(firstDocument.getPage).toHaveBeenCalledTimes(
      ASSIGNMENT_PDF_MAX_PAGES,
    );
    expect(secondDocument.getPage).toHaveBeenCalledTimes(
      ASSIGNMENT_PDF_MAX_PAGES,
    );
    expect(lastDocument.getPage).not.toHaveBeenCalled();
    expect(firstDocument.destroy).toHaveBeenCalledOnce();
    expect(secondDocument.destroy).toHaveBeenCalledOnce();
    expect(lastDocument.destroy).toHaveBeenCalledOnce();
  });

  it("prioritises the total PDF budget when the current file also exceeds 200 pages", async () => {
    const acceptedDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES);
    const bothLimitsDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES + 1);
    for (const candidate of [acceptedDocument, bothLimitsDocument]) {
      parserMocks.getDocument.mockReturnValueOnce({
        promise: Promise.resolve(candidate.document),
      });
    }

    await expect(
      parseAssignmentFiles([
        makeFile("pdf", "accepted.pdf", "application/pdf"),
        makeFile("pdf", "both-limits.pdf", "application/pdf"),
      ]),
    ).rejects.toSatisfy(expectErrorCode("TOTAL_PDF_PAGES_TOO_LARGE"));

    expect(acceptedDocument.getPage).toHaveBeenCalledTimes(
      ASSIGNMENT_PDF_MAX_PAGES,
    );
    expect(bothLimitsDocument.getPage).not.toHaveBeenCalled();
    expect(bothLimitsDocument.destroy).toHaveBeenCalledOnce();
  });

  it("identifies a PDF with no extractable text as scanned", async () => {
    parserMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getTextContent: vi.fn().mockResolvedValue({ items: [] }),
        }),
        destroy: vi.fn(),
      }),
    });
    const file = makeFile("mock-pdf", "scan.pdf", "application/pdf");

    await expect(parseAssignmentFiles([file])).rejects.toSatisfy(
      expectErrorCode("SCANNED_NO_TEXT"),
    );
  });

  it("maps password-protected and corrupt PDFs to distinct codes", async () => {
    const encrypted = Object.assign(new Error("No password given"), {
      name: "PasswordException",
    });
    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.reject(encrypted),
    });
    const encryptedFile = makeFile("pdf", "locked.pdf", "application/pdf");

    await expect(parseAssignmentFiles([encryptedFile])).rejects.toSatisfy(
      expectErrorCode("ENCRYPTED_PDF"),
    );

    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.reject(new Error("Invalid PDF structure")),
    });
    const corruptFile = makeFile("pdf", "broken.pdf", "application/pdf");

    await expect(parseAssignmentFiles([corruptFile])).rejects.toSatisfy(
      expectErrorCode("CORRUPT_DOCUMENT"),
    );
  });

  it("recognizes PNG, JPEG and WebP sources with one bilingual local OCR session", async () => {
    const ocr = makeOcrAdapter({
      textByName: {
        "brief.png": "Assignment title: Local OCR\n截止日期：2026-09-01",
        "rubric.jpg": "Rubric\nAnalysis | 100%",
        "appendix.jpeg": "Appendix requirements",
        "notes.webp": "简体中文说明",
      },
    });
    const progress = vi.fn();

    const result = await parseAssignmentFiles(
      [
        makeImageFile("brief.png", "image/png"),
        makeImageFile("rubric.jpg", "image/jpeg"),
        makeImageFile("appendix.jpeg", "image/jpeg"),
        makeImageFile("notes.webp", "image/webp"),
      ],
      { imageOcrAdapter: ocr.adapter, onImageOcrProgress: progress },
    );

    expect(result.sources.map(({ kind, origin }) => ({ kind, origin }))).toEqual([
      { kind: "png", origin: "ocr" },
      { kind: "jpeg", origin: "ocr" },
      { kind: "jpeg", origin: "ocr" },
      { kind: "webp", origin: "ocr" },
    ]);
    expect(result.text).toContain("截止日期");
    expect(result.text).toContain("简体中文说明");
    expect(ocr.createSession).toHaveBeenCalledOnce();
    expect(ocr.recognize).toHaveBeenCalledTimes(4);
    expect(ocr.terminate).toHaveBeenCalledOnce();
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ currentFile: 4, totalFiles: 4, progress: 1 }),
    );
  });

  it("merges TXT, image and PDF sources in stable order with correct offsets", async () => {
    const ocr = makeOcrAdapter({
      textByName: { "rubric.png": "Rubric\nAnalysis | 100%" },
    });
    const pdf = makePdfDocument(1, {
      pageText: () => "Appendix requirements",
    });
    parserMocks.getDocument.mockReturnValueOnce({
      promise: Promise.resolve(pdf.document),
    });

    const result = await parseAssignmentFiles(
      [
        makeFile("Assignment title: Mixed intake", "brief.txt"),
        makeImageFile("rubric.png", "image/png"),
        makeFile("pdf", "appendix.pdf", "application/pdf"),
      ],
      { imageOcrAdapter: ocr.adapter },
    );

    expect(result.sources.map(({ fileName, origin }) => ({ fileName, origin }))).toEqual([
      { fileName: "brief.txt", origin: "extracted" },
      { fileName: "rubric.png", origin: "ocr" },
      { fileName: "appendix.pdf", origin: "extracted" },
    ]);
    expect(result.sources[1].startOffset).toBe(result.sources[0].endOffset + 2);
    expect(result.sources[2].startOffset).toBe(result.sources[1].endOffset + 2);
    expect(result.text.slice(result.sources[1].startOffset, result.sources[1].endOffset)).toBe(
      "Rubric\nAnalysis | 100%",
    );
    expect(pdf.destroy).toHaveBeenCalledOnce();
    expect(ocr.terminate).toHaveBeenCalledOnce();
  });

  it("retains explicit OCR provenance on evidence derived from an image", async () => {
    const ocr = makeOcrAdapter({
      textByName: {
        "rubric.png": "Assignment title: OCR brief\nRubric\nAnalysis | 100%",
      },
    });
    const parsed = await parseAssignmentFiles(
      [makeImageFile("rubric.png", "image/png")],
      { imageOcrAdapter: ocr.adapter },
    );

    const summary = buildUploadedAssignmentSummary(parsed);
    expect(summary.title.evidence).toMatchObject({
      fileName: "rubric.png",
      origin: "ocr",
    });
    expect(summary.rubric.criteria[0].evidence).toMatchObject({
      fileName: "rubric.png",
      origin: "ocr",
    });
  });

  it("rejects conflicting image extension and media type before OCR starts", async () => {
    const ocr = makeOcrAdapter({});
    const file = makeImageFile("spoofed.png", "image/jpeg");

    await expect(
      parseAssignmentFiles([file], { imageOcrAdapter: ocr.adapter }),
    ).rejects.toSatisfy(expectErrorCode("INVALID_IMAGE"));
    expect(ocr.inspect).not.toHaveBeenCalled();
    expect(ocr.createSession).not.toHaveBeenCalled();
  });

  it("rejects unsupported, empty and over-byte-limit images before OCR starts", async () => {
    const ocr = makeOcrAdapter({});
    const gif = makeFile(new Uint8Array([0x47, 0x49, 0x46]), "page.gif", "image/gif");
    await expect(
      parseAssignmentFiles([gif], { imageOcrAdapter: ocr.adapter }),
    ).rejects.toSatisfy(expectErrorCode("UNSUPPORTED_FILE_TYPE"));

    const empty = makeFile(new Uint8Array(), "empty.png", "image/png");
    await expect(
      parseAssignmentFiles([empty], { imageOcrAdapter: ocr.adapter }),
    ).rejects.toSatisfy(expectErrorCode("EMPTY_FILE"));

    const oversized = makeImageFile("oversized.webp", "image/webp");
    Object.defineProperty(oversized, "size", {
      configurable: true,
      value: ASSIGNMENT_FILE_MAX_BYTES + 1,
    });
    await expect(
      parseAssignmentFiles([oversized], { imageOcrAdapter: ocr.adapter }),
    ).rejects.toSatisfy(expectErrorCode("FILE_TOO_LARGE"));
    expect(ocr.inspect).not.toHaveBeenCalled();
    expect(ocr.createSession).not.toHaveBeenCalled();
  });

  it("enforces decoded image dimensions before creating the OCR worker", async () => {
    const exact = makeOcrAdapter({
      dimensions: { width: ASSIGNMENT_IMAGE_MAX_DIMENSION, height: 1 },
    });
    await expect(
      parseAssignmentFiles([makeImageFile("exact.png", "image/png")], {
        imageOcrAdapter: exact.adapter,
      }),
    ).resolves.toBeDefined();

    const exactPixels = makeOcrAdapter({
      dimensions: { width: 5000, height: ASSIGNMENT_IMAGE_MAX_PIXELS / 5000 },
    });
    await expect(
      parseAssignmentFiles([makeImageFile("exact-pixels.png", "image/png")], {
        imageOcrAdapter: exactPixels.adapter,
      }),
    ).resolves.toBeDefined();

    const tooWide = makeOcrAdapter({
      dimensions: { width: ASSIGNMENT_IMAGE_MAX_DIMENSION + 1, height: 1 },
    });
    await expect(
      parseAssignmentFiles([makeImageFile("too-wide.png", "image/png")], {
        imageOcrAdapter: tooWide.adapter,
      }),
    ).rejects.toSatisfy(expectErrorCode("IMAGE_DIMENSIONS_TOO_LARGE"));
    expect(tooWide.createSession).not.toHaveBeenCalled();

    const tooManyPixels = makeOcrAdapter({
      dimensions: { width: 5000, height: Math.floor(ASSIGNMENT_IMAGE_MAX_PIXELS / 5000) + 1 },
    });
    await expect(
      parseAssignmentFiles([makeImageFile("large.png", "image/png")], {
        imageOcrAdapter: tooManyPixels.adapter,
      }),
    ).rejects.toSatisfy(expectErrorCode("IMAGE_DIMENSIONS_TOO_LARGE"));
    expect(tooManyPixels.createSession).not.toHaveBeenCalled();
  });

  it("uses stable OCR failure codes and always terminates an initialized worker", async () => {
    const empty = makeOcrAdapter({ textByName: { "blank.png": " \n " } });
    await expect(
      parseAssignmentFiles([makeImageFile("blank.png", "image/png")], {
        imageOcrAdapter: empty.adapter,
      }),
    ).rejects.toSatisfy(expectErrorCode("OCR_NO_TEXT"));
    expect(empty.terminate).toHaveBeenCalledOnce();

    const unavailable = makeOcrAdapter({ createError: new Error("worker blocked") });
    await expect(
      parseAssignmentFiles([makeImageFile("brief.png", "image/png")], {
        imageOcrAdapter: unavailable.adapter,
      }),
    ).rejects.toSatisfy(expectErrorCode("OCR_UNAVAILABLE"));
    expect(unavailable.createSession).toHaveBeenCalledOnce();
  });

  it("keeps a successful parse when best-effort OCR worker cleanup fails", async () => {
    const ocr = makeOcrAdapter({ terminateError: new Error("cleanup failed") });

    await expect(
      parseAssignmentFiles([makeImageFile("brief.png", "image/png")], {
        imageOcrAdapter: ocr.adapter,
      }),
    ).resolves.toMatchObject({ sources: [expect.objectContaining({ origin: "ocr" })] });
    expect(ocr.terminate).toHaveBeenCalledOnce();
  });

  it("applies the existing selection-wide text budget to OCR output", async () => {
    const ocr = makeOcrAdapter({
      textByName: {
        "huge.png": "x".repeat(ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS + 1),
      },
    });

    await expect(
      parseAssignmentFiles([makeImageFile("huge.png", "image/png")], {
        imageOcrAdapter: ocr.adapter,
      }),
    ).rejects.toSatisfy(expectErrorCode("EXTRACTED_TEXT_TOO_LARGE"));
    expect(ocr.terminate).toHaveBeenCalledOnce();
  });

  it.each([
    {
      code: "EXTRACTED_TEXT_TOO_MANY_LINES" as const,
      text: makeLineText(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES + 1),
    },
    {
      code: "EXTRACTED_TEXT_TOO_MANY_WORDS" as const,
      text: makeWordText(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS + 1),
    },
  ])("applies the existing selection-wide $code budget to OCR output", async ({ code, text }) => {
    const ocr = makeOcrAdapter({ textByName: { "huge.png": text } });

    await expect(
      parseAssignmentFiles([makeImageFile("huge.png", "image/png")], {
        imageOcrAdapter: ocr.adapter,
      }),
    ).rejects.toSatisfy(expectErrorCode(code));
    expect(ocr.terminate).toHaveBeenCalledOnce();
  });
});

describe("parseAssignmentFilesWithRecovery", () => {
  beforeEach(() => {
    parserMocks.readDocx.mockReset();
    parserMocks.getDocument.mockReset();
  });

  it("retains readable files in selection order and reports an unsupported middle file", async () => {
    const first = makeFile("Assignment title: Queue Improvement", "brief.txt");
    const unsupported = makeFile("legacy", "rubric.doc", "application/msword");
    const third = makeFile("Rubric\nAnalysis | 100%", "rubric.txt");

    const result = await parseAssignmentFilesWithRecovery([
      first,
      unsupported,
      third,
    ]);

    expect(result.selectedFileCount).toBe(3);
    expect(result.parsed.sources.map((source) => source.id)).toEqual([
      "source-1",
      "source-3",
    ]);
    expect(result.parsed.sources.map((source) => source.fileName)).toEqual([
      "brief.txt",
      "rubric.txt",
    ]);
    expect(result.parsed.sources[1].startOffset).toBe(
      result.parsed.sources[0].endOffset + 2,
    );
    expect(result.parsed.totalBytes).toBe(first.size + third.size);
    expect(result.skippedFiles).toEqual([
      expect.objectContaining({
        inputIndex: 1,
        fileName: "rubric.doc",
        code: "UNSUPPORTED_FILE_TYPE",
      }),
    ]);
  });

  it("skips malformed UTF-8 while preserving readable files in a mixed batch", async () => {
    const first = makeFile("Assignment title: Safe Brief", "brief.txt");
    const malformed = makeFile(
      new Uint8Array([0x52, 0x75, 0x62, 0x72, 0x69, 0x63, 0x3a, 0x20, 0x80]),
      "malformed.txt",
    );
    const third = makeFile("Rubric\nAnalysis | 100%", "rubric.txt");

    const result = await parseAssignmentFilesWithRecovery([
      first,
      malformed,
      third,
    ]);

    expect(result.parsed.sources.map((source) => source.id)).toEqual([
      "source-1",
      "source-3",
    ]);
    expect(result.parsed.text).toBe(
      "Assignment title: Safe Brief\n\nRubric\nAnalysis | 100%",
    );
    expect(result.parsed.totalBytes).toBe(first.size + third.size);
    expect(result.skippedFiles).toEqual([
      expect.objectContaining({
        inputIndex: 1,
        fileName: "malformed.txt",
        code: "INVALID_TEXT_ENCODING",
      }),
    ]);
  });

  it("returns a friendly per-file encoding failure when no TXT is readable", async () => {
    const malformed = makeFile(
      new Uint8Array([0xf0, 0x28, 0x8c, 0x28]),
      "malformed.txt",
    );

    await expect(
      parseAssignmentFilesWithRecovery([malformed]),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(AssignmentFileBatchParseError);
      expect((error as Error).message).toBe(
        "None of the selected files could be read safely.",
      );
      expect((error as AssignmentFileBatchParseError).failures).toEqual([
        expect.objectContaining({
          inputIndex: 0,
          fileName: "malformed.txt",
          code: "INVALID_TEXT_ENCODING",
          message:
            '"malformed.txt" is not valid UTF-8 text. Save it as UTF-8 and try again.',
        }),
      ]);
      return true;
    });
  });

  it("continues after a corrupt document and keeps later source identity", async () => {
    parserMocks.readDocx.mockRejectedValue(new Error("invalid zip"));
    const files = [
      makeFile("Assignment title: Service Report", "brief.txt"),
      makeFile(
        "broken",
        "broken.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
      makeFile("Rubric\nAnalysis | 100%", "rubric.txt"),
    ];

    const result = await parseAssignmentFilesWithRecovery(files);

    expect(result.parsed.sources.map((source) => source.id)).toEqual([
      "source-1",
      "source-3",
    ]);
    expect(result.skippedFiles).toEqual([
      expect.objectContaining({ inputIndex: 1, code: "CORRUPT_DOCUMENT" }),
    ]);
  });

  it("returns every per-file issue when the whole batch is unreadable", async () => {
    const files = [
      makeFile("legacy", "brief.doc", "application/msword"),
      makeFile("", "empty.txt"),
    ];

    await expect(parseAssignmentFilesWithRecovery(files)).rejects.toSatisfy(
      (error: unknown) => {
        expect(error).toBeInstanceOf(AssignmentFileBatchParseError);
        expect(
          (error as AssignmentFileBatchParseError).failures.map((failure) => ({
            inputIndex: failure.inputIndex,
            code: failure.code,
          })),
        ).toEqual([
          { inputIndex: 0, code: "UNSUPPORTED_FILE_TYPE" },
          { inputIndex: 1, code: "EMPTY_FILE" },
        ]);
        return true;
      },
    );
  });

  it("keeps extracted-text exhaustion as a batch-level failure", async () => {
    parserMocks.readDocx.mockResolvedValue({
      value: "x".repeat(ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS),
    });
    const trailing = makeFile("Rubric\nAnalysis | 100%", "rubric.txt");
    const trailingRead = vi.spyOn(trailing, "arrayBuffer");
    const files = [
      makeFile("Readable brief", "brief.txt"),
      makeFile(
        "large-docx",
        "large.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
      trailing,
    ];

    await expect(parseAssignmentFilesWithRecovery(files)).rejects.toSatisfy(
      expectErrorCode("EXTRACTED_TEXT_TOO_LARGE"),
    );
    expect(trailingRead).not.toHaveBeenCalled();
  });

  it.each([
    {
      code: "EXTRACTED_TEXT_TOO_MANY_LINES" as const,
      content: makeLineText(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES + 1),
      name: "line exhaustion",
    },
    {
      code: "EXTRACTED_TEXT_TOO_MANY_WORDS" as const,
      content: makeWordText(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS + 1),
      name: "word exhaustion",
    },
  ])("keeps $name fatal and stops before later files", async ({ code, content }) => {
    const trailing = makeFile("Rubric\nAnalysis | 100%", "rubric.txt");
    const trailingRead = vi.spyOn(trailing, "arrayBuffer");

    await expect(
      parseAssignmentFilesWithRecovery([
        makeFile("Readable brief", "brief.txt"),
        makeFile(content, "resource-heavy.txt"),
        trailing,
      ]),
    ).rejects.toSatisfy(expectErrorCode(code));
    expect(trailingRead).not.toHaveBeenCalled();
  });

  it("charges a skipped PDF's metadata pages to the 400-page selection budget", async () => {
    const skippedDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES + 1);
    const acceptedPageCount =
      ASSIGNMENT_PDFS_MAX_TOTAL_PAGES - (ASSIGNMENT_PDF_MAX_PAGES + 1);
    const acceptedDocument = makePdfDocument(acceptedPageCount);
    for (const candidate of [skippedDocument, acceptedDocument]) {
      parserMocks.getDocument.mockReturnValueOnce({
        promise: Promise.resolve(candidate.document),
      });
    }

    const result = await parseAssignmentFilesWithRecovery([
      makeFile("pdf", "oversized.pdf", "application/pdf"),
      makeFile("pdf", "accepted.pdf", "application/pdf"),
    ]);

    expect(result.parsed.sources.map((source) => source.id)).toEqual(["source-2"]);
    expect(result.parsed.sources[0].pageCount).toBe(acceptedPageCount);
    expect(result.skippedFiles).toEqual([
      expect.objectContaining({
        inputIndex: 0,
        code: "PDF_TOO_MANY_PAGES",
      }),
    ]);
    expect(skippedDocument.getPage).not.toHaveBeenCalled();
    expect(skippedDocument.destroy).toHaveBeenCalledOnce();
    expect(acceptedDocument.getPage).toHaveBeenCalledTimes(acceptedPageCount);
    expect(acceptedDocument.destroy).toHaveBeenCalledOnce();
  });

  it("keeps total PDF page exhaustion fatal during mixed recovery", async () => {
    const firstDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES + 1);
    const secondDocument = makePdfDocument(ASSIGNMENT_PDF_MAX_PAGES);
    for (const candidate of [firstDocument, secondDocument]) {
      parserMocks.getDocument.mockReturnValueOnce({
        promise: Promise.resolve(candidate.document),
      });
    }
    const trailing = makeFile("Rubric\nAnalysis | 100%", "rubric.txt");
    const trailingRead = vi.spyOn(trailing, "arrayBuffer");

    await expect(
      parseAssignmentFilesWithRecovery([
        makeFile("pdf", "skipped-201-pages.pdf", "application/pdf"),
        makeFile("pdf", "over-budget-200-pages.pdf", "application/pdf"),
        trailing,
      ]),
    ).rejects.toSatisfy(expectErrorCode("TOTAL_PDF_PAGES_TOO_LARGE"));

    expect(firstDocument.getPage).not.toHaveBeenCalled();
    expect(firstDocument.destroy).toHaveBeenCalledOnce();
    expect(secondDocument.getPage).not.toHaveBeenCalled();
    expect(secondDocument.destroy).toHaveBeenCalledOnce();
    expect(trailingRead).not.toHaveBeenCalled();
  });

  it("rejects selection-wide file count and byte limits before reading files", async () => {
    const tooMany = Array.from(
      { length: ASSIGNMENT_FILE_MAX_COUNT + 1 },
      (_, index) => makeFile(`Brief ${index + 1}`, `brief-${index + 1}.txt`),
    );
    const tooManyReads = tooMany.map((file) => vi.spyOn(file, "arrayBuffer"));

    await expect(parseAssignmentFilesWithRecovery(tooMany)).rejects.toSatisfy(
      expectErrorCode("TOO_MANY_FILES"),
    );
    expect(tooManyReads.every((read) => read.mock.calls.length === 0)).toBe(true);

    const unsupported = makeFile("legacy", "brief.doc", "application/msword");
    const readable = makeFile("Readable brief", "brief.txt");
    Object.defineProperty(unsupported, "size", {
      configurable: true,
      value: ASSIGNMENT_FILES_MAX_TOTAL_BYTES,
    });
    Object.defineProperty(readable, "size", {
      configurable: true,
      value: 1,
    });
    const unsupportedRead = vi.spyOn(unsupported, "arrayBuffer");
    const readableRead = vi.spyOn(readable, "arrayBuffer");

    await expect(
      parseAssignmentFilesWithRecovery([unsupported, readable]),
    ).rejects.toSatisfy(expectErrorCode("TOTAL_FILE_SIZE_TOO_LARGE"));
    expect(unsupportedRead).not.toHaveBeenCalled();
    expect(readableRead).not.toHaveBeenCalled();
  });

  it("stops the batch when a local parser is unavailable", async () => {
    parserMocks.readDocx.mockRejectedValue(
      new AssignmentFileParseError(
        "PARSER_UNAVAILABLE",
        "The local DOCX reader is unavailable.",
        "brief.docx",
      ),
    );
    const trailing = makeFile("Rubric\nAnalysis | 100%", "rubric.txt");
    const trailingRead = vi.spyOn(trailing, "arrayBuffer");

    await expect(
      parseAssignmentFilesWithRecovery([
        makeFile("Readable brief", "brief.txt"),
        makeFile(
          "docx",
          "brief.docx",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
        trailing,
      ]),
    ).rejects.toSatisfy(expectErrorCode("PARSER_UNAVAILABLE"));
    expect(trailingRead).not.toHaveBeenCalled();
  });

  it("bounds unsafe failure display names without retaining the full name", async () => {
    const unsafeName = `${"<img onerror=alert(1)>".repeat(20)}.txt`;
    const invalid = makeFile("unsafe name", unsafeName);
    const readable = makeFile("Assignment title: Safe Brief", "brief.txt");

    const result = await parseAssignmentFilesWithRecovery([invalid, readable]);

    expect(result.skippedFiles[0]).toMatchObject({
      inputIndex: 0,
      code: "INVALID_FILE_NAME",
    });
    expect(result.skippedFiles[0].fileName.length).toBeLessThanOrEqual(255);
    expect(result.skippedFiles[0].fileName).not.toBe(unsafeName);
  });

  it("recovers from one damaged image while preserving mixed-batch source order", async () => {
    const inspect = vi.fn().mockImplementation(async (file: File) => {
      if (file.name === "broken.png") throw new Error("decode failed");
      return { width: 800, height: 600 };
    });
    const recognize = vi.fn().mockResolvedValue("Rubric\nAnalysis | 100%");
    const terminate = vi.fn();
    const adapter: AssignmentImageOcrAdapter = {
      inspect,
      createSession: vi.fn().mockResolvedValue({ recognize, terminate }),
    };

    const result = await parseAssignmentFilesWithRecovery(
      [
        makeFile("Assignment title: Safe brief", "brief.txt"),
        makeImageFile("broken.png", "image/png"),
        makeImageFile("rubric.jpg", "image/jpeg"),
      ],
      { imageOcrAdapter: adapter },
    );

    expect(result.parsed.sources.map((source) => source.id)).toEqual([
      "source-1",
      "source-3",
    ]);
    expect(result.parsed.sources[1]).toMatchObject({ origin: "ocr", kind: "jpeg" });
    expect(result.skippedFiles).toEqual([
      expect.objectContaining({ inputIndex: 1, code: "INVALID_IMAGE" }),
    ]);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it("treats OCR no-text as recoverable but keeps selection-wide budgets fatal", async () => {
    const recoverable = makeOcrAdapter({
      textByName: { "blank.png": "", "good.png": "Assignment title: Good" },
    });
    const recovered = await parseAssignmentFilesWithRecovery(
      [makeImageFile("blank.png", "image/png"), makeImageFile("good.png", "image/png")],
      { imageOcrAdapter: recoverable.adapter },
    );
    expect(recovered.skippedFiles[0]).toMatchObject({ code: "OCR_NO_TEXT" });
    expect(recovered.parsed.sources[0].id).toBe("source-2");

    const fatal = makeOcrAdapter({
      textByName: { "huge.png": "x".repeat(ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS + 1) },
    });
    await expect(
      parseAssignmentFilesWithRecovery(
        [makeImageFile("huge.png", "image/png"), makeFile("trailing", "later.txt")],
        { imageOcrAdapter: fatal.adapter },
      ),
    ).rejects.toSatisfy(expectErrorCode("EXTRACTED_TEXT_TOO_LARGE"));
    expect(fatal.terminate).toHaveBeenCalledOnce();
  });
});

describe("buildUploadedAssignmentSummary", () => {
  it.each([
    {
      code: "EXTRACTED_TEXT_TOO_LARGE" as const,
      makeInput: () =>
        "x".repeat(ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS + 1),
      name: "character",
    },
    {
      code: "EXTRACTED_TEXT_TOO_MANY_LINES" as const,
      makeInput: () =>
        makeLineText(ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES + 1),
      name: "line",
    },
    {
      code: "EXTRACTED_TEXT_TOO_MANY_WORDS" as const,
      makeInput: () =>
        makeWordText(ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS + 1),
      name: "word",
    },
  ])("rejects a direct string over the $name limit", ({ code, makeInput }) => {
    let caught: unknown;
    try {
      buildUploadedAssignmentSummary(makeInput());
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AssignmentFileParseError);
    expect((caught as AssignmentFileParseError).code).toBe(code);
    expect((caught as AssignmentFileParseError).fileName).toBeNull();
  });

  it("keeps a matched value inside a capped excerpt from a long source line", async () => {
    const rawDate = "22 July 2026";
    const longLine = `${"context-before ".repeat(80)}Deadline: ${rawDate} ${"context-after ".repeat(80)}`;
    const parsed = await parseAssignmentFiles([
      makeFile(longLine, "long-line.txt"),
    ]);

    const summary = buildUploadedAssignmentSummary(parsed);
    const evidence = summary.dueDate.evidence;

    expect(summary.dueDate.raw).toBe(rawDate);
    expect(evidence).not.toBeNull();
    expect(evidence?.excerpt.length).toBeLessThanOrEqual(
      ASSIGNMENT_EVIDENCE_EXCERPT_MAX_CHARACTERS,
    );
    expect(evidence?.excerpt).toContain(rawDate);
    expect(
      parsed.text.slice(evidence?.startOffset, evidence?.endOffset),
    ).toBe(evidence?.excerpt);
  });

  it("extracts only explicit assignment fields and complete rubric weights", () => {
    const summary = buildUploadedAssignmentSummary(`
Assignment title: Service Operations Improvement Report
Due date: 22 July 2026
Word count: 2,000 words
Use Harvard referencing throughout.

Rubric
- Problem diagnosis — 25%
- Application of operations theory — 25%
- Evidence and analysis — 20%
- Quality of recommendations — 20%
- Structure and academic communication — 10%
    `);

    expect(summary).toMatchObject({
      status: "complete",
      title: { value: "Service Operations Improvement Report", status: "found" },
      dueDate: { value: "22 July 2026", status: "found" },
      wordCount: { value: 2000, status: "found" },
      citationStyle: { value: "Harvard", status: "found" },
      rubric: { status: "complete", totalWeight: 100 },
    });
    expect(summary.rubric.criteria.map(({ name, weight }) => ({ name, weight }))).toEqual([
      { name: "Problem diagnosis", weight: 25 },
      { name: "Application of operations theory", weight: 25 },
      { name: "Evidence and analysis", weight: 20 },
      { name: "Quality of recommendations", weight: 20 },
      { name: "Structure and academic communication", weight: 10 },
    ]);
  });

  it("marks an unrecognised rubric incomplete without inventing criteria or weights", () => {
    const summary = buildUploadedAssignmentSummary(`
Operations Management Report
Due date: 22 July 2026
Word count: 2,000 words
Use APA 7th edition referencing.
Your work will be assessed against the course rubric.
    `);

    expect(summary.status).toBe("incomplete");
    expect(summary.title.status).toBe("inferred");
    expect(summary.rubric).toMatchObject({
      status: "incomplete",
      criteria: [],
      totalWeight: null,
    });
    expect(summary.rubric.message).toContain("no weights were assumed");
  });

  it("retains explicit criteria but leaves missing weights null", () => {
    const summary = buildUploadedAssignmentSummary(`
Assignment title: Retail Operations Analysis
Rubric
- Problem diagnosis
- Recommendations — 40%
    `);

    expect(summary.rubric.status).toBe("incomplete");
    expect(summary.rubric.totalWeight).toBeNull();
    expect(summary.rubric.criteria).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Problem diagnosis", weight: null }),
        expect.objectContaining({ name: "Recommendations", weight: 40 }),
      ]),
    );
  });
});
