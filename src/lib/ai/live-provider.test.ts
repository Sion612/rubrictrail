// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAiLiveProvider } from "@/lib/ai/live-provider";
import { LIVE_BRIEF_DOCUMENT_ID, LIVE_DRAFT_ID } from "@/lib/ai/live-validation";
import { SAMPLE_ASSIGNMENT, SAMPLE_DRAFT_CHECK, SAMPLE_DRAFT_TEXT } from "@/lib/sample-data";

vi.mock("server-only", () => ({}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Exercise the installed SDK's schema conversion and response parser, without a network call.
function offlineProvider(output: unknown) {
  const requests: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const request = new Request(url, init);
    requests.push(await request.json());
    return Response.json({
      object: "response",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: JSON.stringify(output), annotations: [] }],
      }],
    });
  });
  const provider = new OpenAiLiveProvider({ apiKey: "offline-test", model: "gpt-5.6", timeout: 10_000 });
  return { provider, requests };
}

const draft = {
  assignment: SAMPLE_ASSIGNMENT,
  draftText: SAMPLE_DRAFT_TEXT,
  section: "analysis-recommendations",
};

function draftResponse() {
  return {
    ...SAMPLE_DRAFT_CHECK,
    draftId: LIVE_DRAFT_ID,
    feedback: SAMPLE_DRAFT_CHECK.feedback.map((item) => ({
      ...item,
      action: item.action ?? null,
      successCheck: item.successCheck ?? null,
      guidance: item.guidance ?? null,
    })),
  };
}

describe("Live structured outputs", () => {
  it("reports an SDK timeout as retryable after the request attempts expire", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((_url: unknown, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("Timed out", "AbortError")));
    }));
    vi.stubGlobal("fetch", fetch);
    const provider = new OpenAiLiveProvider({ apiKey: "offline-test", model: "gpt-5.6", timeout: 10_000 });

    const result = provider.checkDraft(draft).catch((error: unknown) => error);
    await vi.runAllTimersAsync();

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(await result).toMatchObject({ code: "UPSTREAM_TIMEOUT", status: 504, retryable: true });
  });

  it("uses a strict format and restores absent locator fields without losing source links", async () => {
    const { sourceDocuments, ...analysis } = SAMPLE_ASSIGNMENT;
    const evidence = analysis.evidence.map((item) => ({ ...item, documentId: LIVE_BRIEF_DOCUMENT_ID }));
    const assignmentText = evidence.map((item) => item.excerpt).join("\n");
    const { provider, requests } = offlineProvider({
      ...analysis,
      evidence: evidence.map((item) => ({
        ...item,
        locator: { page: null, section: null, paragraph: null, ...item.locator },
      })),
    });

    const result = await provider.analyzeAssignment({ assignmentText });
    expect(requests).toMatchObject([{
      store: false,
      text: { format: { type: "json_schema", strict: true, name: "rubrictrail_assignment_analysis" } },
    }]);
    expect(result.evidence).toStrictEqual(evidence);
    expect(result.sourceDocuments).not.toEqual(sourceDocuments);
    expect(result.sourceDocuments.map((doc) => doc.content)).toEqual([assignmentText]);
  });

  it("round-trips populated feedback and omits null fields in the local result", async () => {
    const { provider, requests } = offlineProvider(draftResponse());
    const result = await provider.checkDraft(draft);
    expect(requests).toMatchObject([{
      store: false,
      text: { format: { type: "json_schema", strict: true, name: "rubrictrail_draft_check" } },
    }]);
    expect(result).toStrictEqual({ ...SAMPLE_DRAFT_CHECK, draftId: LIVE_DRAFT_ID });
  });

  it("still checks trusted identifiers after decoding the transport format", async () => {
    const { provider, requests } = offlineProvider({ ...draftResponse(), draftId: "invented-id" });
    await expect(provider.checkDraft(draft)).rejects.toMatchObject({ code: "MODEL_OUTPUT_INVALID" });
    expect(requests).toHaveLength(1);
  });

  it("rejects a fabricated source excerpt after decoding a nullable locator", async () => {
    const { provider, requests } = offlineProvider({
      ...SAMPLE_ASSIGNMENT,
      sourceDocuments: undefined,
      evidence: SAMPLE_ASSIGNMENT.evidence.map((item) => ({
        ...item,
        documentId: LIVE_BRIEF_DOCUMENT_ID,
        locator: { page: 1, section: null, paragraph: null },
      })),
    });
    await expect(provider.analyzeAssignment({ assignmentText: "An unrelated fictional brief." }))
      .rejects.toMatchObject({ code: "MODEL_OUTPUT_INVALID" });
    expect(requests).toHaveLength(1);
  });

  it.each([
    { unexpected: null },
    { action: undefined },
    { action: "" },
  ])("rejects invalid structured feedback %j", async (invalid) => {
    const output = draftResponse();
    const { provider, requests } = offlineProvider({
      ...output,
      feedback: output.feedback.map((item) => ({ ...item, ...invalid })),
    });
    await expect(provider.checkDraft(draft)).rejects.toMatchObject({ code: "MODEL_OUTPUT_INVALID" });
    expect(requests).toHaveLength(1);
  });
});
