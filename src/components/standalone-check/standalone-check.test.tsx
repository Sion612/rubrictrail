import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { draftFromUpload } from "@/lib/uploaded-project";
import { sourceAwareTextUpload } from "../../../tests/source-aware-upload-fixture";
import { StandaloneCheckView } from "./standalone-check";

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });

beforeEach(() => {
  Object.defineProperty(window, "scrollTo", { configurable: true, value: vi.fn() });
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("independent draft review", () => {
  it("protects an example after the first note and clears back to blank inputs", () => {
    const dirty = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<StandaloneCheckView startWithExample onDirtyChange={dirty} />);
    expect(screen.getByText("0 of 2 checked")).toBeVisible();
    expect(dirty).not.toHaveBeenCalled();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);

    fill("Your self-check", "Verify the hand-off.");
    expect(dirty).toHaveBeenCalledWith(true);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    fireEvent.click(button("Clear"));
    expect(screen.getByDisplayValue("Verify the hand-off.")).toBeVisible();
    confirm.mockReturnValue(true);
    fireEvent.click(button("Clear"));
    expect(screen.getByRole("textbox", { name: "Brief or rubric" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Your draft" })).toHaveValue("");
    expect(dirty).toHaveBeenLastCalledWith(false);
  });

  it("keeps notes, clears decisions and hides stale passages after a draft change", () => {
    render(<StandaloneCheckView />);
    fireEvent.click(button("Use example"));
    fireEvent.click(button("Review requirements"));
    const checked = screen.getByRole("checkbox", { name: "I reviewed Process map" });
    expect(checked).not.toBeChecked();
    fireEvent.click(checked);
    fill("Your self-check", "Check the second step");
    fill("Your draft", "Here are my recommendations.");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(button("Refresh checklist"));
    expect(checked).not.toBeChecked();
    expect(screen.getByDisplayValue("Check the second step")).toBeVisible();
    expect(screen.queryByText(/A process map shows/)).not.toBeInTheDocument();
    expect(button(/Recommendations \(40%\)/)).toHaveTextContent("Possible match");
    expect(screen.getByText("0 of 2 checked")).toBeVisible();
  });

  it("visits the next unchecked row, supports additions and shows filtered review state", async () => {
    render(<StandaloneCheckView />);
    fill("Brief or rubric", "Rubric\nProcess map 60%\nWriting 40%");
    fireEvent.click(button("Review requirements"));
    fireEvent.click(button("Next unchecked item"));
    await waitFor(() => expect(button(/^Writing/)).toHaveFocus());
    fireEvent.click(button("Unchecked only"));
    fireEvent.click(screen.getByRole("checkbox", { name: "I reviewed Writing" }));
    expect(button(/^Process map/)).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("button", { name: /^Writing/ })).not.toBeInTheDocument();
    fill("Add a missing requirement", "Compare alternatives");
    fireEvent.click(button("Add requirement"));
    expect(screen.getByText("1 of 3 checked")).toBeVisible();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(button("Remove Compare alternatives from this checklist"));
    expect(confirm).toHaveBeenCalledOnce();
    expect(screen.getByText("1 of 3 checked")).toBeVisible();
    confirm.mockReturnValueOnce(true);
    fireEvent.click(button("Remove Compare alternatives from this checklist"));
    expect(screen.getByText("1 of 2 checked")).toBeVisible();
    fireEvent.click(button("Show all"));
    expect(screen.getByRole("checkbox", { name: "I reviewed Writing" })).toBeChecked();
  });

  it("warns about duplicate marks until resolved and never jumps to the current open row", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<StandaloneCheckView />);
    fill("Brief or rubric", "Rubric\nAnalysis 15 marks\nAnalysis 25 marks");
    fireEvent.click(button("Review requirements"));
    expect(screen.getByText(/items have the same name/)).toBeVisible();
    expect(button(/^Analysis \(15 marks\)/)).toBeVisible();
    fireEvent.click(button("Remove Analysis from this checklist"));
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByText(/items have the same name/)).not.toBeInTheDocument();
    expect(button(/^Analysis \(25 marks\)/)).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("button", { name: "Next unchecked item" })).not.toBeInTheDocument();
    expect(screen.queryByText(/You reviewed every/)).not.toBeInTheDocument();
    expect(screen.getByText("0 of 1 checked")).toBeVisible();
  });

  it("protects manual work when a source refresh or clearing the check is cancelled", () => {
    const dirty = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<StandaloneCheckView onDirtyChange={dirty} />);
    fill("Brief or rubric", "Explain delays.");
    fireEvent.click(button("Review requirements"));
    fill("Your self-check", "Look at the process diagram");
    fill("Brief or rubric", "Compare scenarios.");
    fireEvent.click(button("Refresh checklist"));
    expect(confirm).toHaveBeenCalledOnce();
    fireEvent.click(button("Restore previous brief"));
    expect(screen.getByDisplayValue("Look at the process diagram")).toBeVisible();
    fill("Brief or rubric", "Compare scenarios.");
    confirm.mockReturnValueOnce(true);
    fireEvent.click(button("Refresh checklist"));
    expect(screen.queryByDisplayValue("Look at the process diagram")).not.toBeInTheDocument();
    fireEvent.click(button("Clear"));
    expect(screen.getByLabelText("Brief or rubric")).toHaveValue("Compare scenarios.");
    confirm.mockReturnValueOnce(true);
    fireEvent.click(button("Clear"));
    expect(screen.getByLabelText("Brief or rubric")).toHaveValue("");
    expect(dirty).toHaveBeenLastCalledWith(false);
  });

  it("recovers a hidden review after undoing the last edit or filtering down to one row", () => {
    render(<StandaloneCheckView />);
    fireEvent.click(button("Use example"));
    fireEvent.click(button("Review requirements"));
    const brief = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Brief or rubric" }).value;
    fill("Your self-check", "Keep this note");
    fill("Brief or rubric", brief + "!");
    fill("Brief or rubric", brief);
    expect(screen.getByDisplayValue("Keep this note")).toBeVisible();
    fireEvent.click(button("Unchecked only"));
    fireEvent.click(screen.getByRole("checkbox", { name: /Process map/ }));
    fireEvent.click(button("Remove Recommendations from this checklist"));
    fireEvent.click(button("Show all"));
    fireEvent.click(button(/^Process map/));
    expect(screen.getByDisplayValue("Keep this note")).toBeVisible();
  });

  it("does not repeat unchanged metadata or display a removed suggestion as a warning", () => {
    const result = sourceAwareTextUpload("Deadline: 21 June 2027\nWord limit: 500 words\nCitation style: APA\n- Research notes\n- Process map");
    const edits = draftFromUpload(result);
    render(<StandaloneCheckView imported={{ summary: result.summary, edits, ocr: false }} />);
    fireEvent.click(button("Review requirements"));
    expect(screen.getByText("Deadline: 21 June 2027")).toBeVisible();
    expect(screen.getByText("Word limit: 500 words")).toBeVisible();
    expect(screen.getByText("Citation style: APA")).toBeVisible();
    expect(screen.queryByText(/in your form ·/)).not.toBeInTheDocument();
    expect(screen.getByText(/Some lines look like/)).toBeVisible();
    fireEvent.click(button("Remove Research notes from this checklist"));
    fireEvent.click(button("Remove Process map from this checklist"));
    expect(screen.queryByText(/Some lines look like/)).not.toBeInTheDocument();
  });

  it("shows the revised form alongside original limits and flags the edited weights", () => {
    const result = sourceAwareTextUpload("Word limit: 500 words\nCitation style: APA\nRubric\nAnalysis 60%\nWriting 40%");
    const edits = draftFromUpload(result);
    edits.criteria.forEach((item) => { item.weight = "70"; });
    edits.wordCount = "1800";
    edits.citationStyle = "MLA";
    render(<StandaloneCheckView imported={{ summary: result.summary, edits, ocr: false }} />);
    fireEvent.click(button("Review requirements"));
    expect(screen.getByText("Word limit: 500 words")).toBeVisible();
    expect(screen.getByText("Citation style: APA")).toBeVisible();
    expect(screen.getByText(/Word count in your form · 1800/)).toBeVisible();
    expect(screen.getByText(/Citation style in your form · MLA/)).toBeVisible();
    expect(screen.getByText(/percentages are unconfirmed/)).toBeVisible();
  });

  it("allows manual lines when only metadata was imported and protects unsaved additions", () => {
    const result = sourceAwareTextUpload("Deadline: 21 June 2027\nWord limit: 500 words");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const back = vi.fn();
    render(<StandaloneCheckView imported={{
      summary: result.summary, edits: draftFromUpload(result), ocr: false,
    }} onBack={back} />);
    expect(screen.getByLabelText("Brief or rubric")).not.toHaveAttribute("readonly");
    fill("Brief or rubric", "Explain the survey\n\nAppendix: a map.");
    fireEvent.click(button("Back to assignment details"));
    expect(confirm).toHaveBeenCalledOnce();
    expect(back).not.toHaveBeenCalled();
    fireEvent.click(button("Review requirements"));
    expect(screen.getByText("Deadline: 21 June 2027")).toBeVisible();
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.getByText("Appendix: a map.")).toBeVisible();
    expect(screen.queryByText("Requirement in source")).not.toBeInTheDocument();
    confirm.mockReturnValueOnce(true);
    fireEvent.click(button("Clear"));
    expect(screen.getByLabelText("Brief or rubric")).toHaveValue("");
    fireEvent.click(button("Back to assignment details"));
    expect(back).toHaveBeenCalledOnce();
  });

  it("requires a decision before using a partially readable brief and preserves earlier work on cancel", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<StandaloneCheckView />);
    fill("Brief or rubric", "Explain the survey.");
    fill("Your draft", "My earlier draft");
    const files = [
      new File(["Requirements:\n1. Compare approaches."], "assignment.txt", { type: "text/plain" }),
      new File(["bad"], "unreadable.bin"),
    ];
    const choose = () => fireEvent.change(screen.getByTestId("review-source-file"), { target: { files } });
    choose();
    expect(await screen.findByText(/We read 1 of 2 files/)).toBeVisible();
    expect(screen.getByText(/unreadable\.bin/)).toBeVisible();
    expect(screen.getByLabelText("Brief or rubric")).toHaveValue("Explain the survey.");
    expect(button("Review requirements")).toBeDisabled();
    fireEvent.click(button("Keep current text"));
    expect(screen.getByLabelText("Brief or rubric")).toHaveValue("Explain the survey.");
    choose();
    fireEvent.click(await screen.findByRole("button", { name: "Review 1 ready file" }));
    expect(screen.getByLabelText("Brief or rubric")).toHaveValue("Requirements:\n1. Compare approaches.");
    expect(screen.getByLabelText("Your draft")).toHaveValue("My earlier draft");
    fireEvent.click(button("Review requirements"));
    expect(screen.getByRole("checkbox", { name: "I reviewed Compare approaches." })).not.toBeChecked();
    expect(screen.getByText(/Files left out of this check · 1/)).toBeVisible();
  });

  it("keeps input recoverable when a file fails or text exceeds the local limits", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<StandaloneCheckView />);
    fireEvent.click(button("Review requirements"));
    expect(screen.getByRole("alert")).toHaveTextContent("Add a brief");
    const source = screen.getByLabelText("Brief or rubric");
    expect(source).toHaveFocus();
    expect(source).toHaveAccessibleDescription(/Add a brief/);
    expect(source).toHaveAttribute("aria-invalid", "true");
    fill("Brief or rubric", "x".repeat(100_001));
    fireEvent.click(button("Review requirements"));
    expect(screen.getByRole("alert")).toHaveTextContent("100,000");
    expect(source).toHaveAccessibleDescription(/100,000/);
    fill("Brief or rubric", "Discuss limitations.");
    expect(source).not.toHaveAttribute("aria-invalid");
    expect(source).not.toHaveAttribute("aria-describedby");
    fill("Your draft", "Keep this text.");
    fireEvent.change(screen.getByTestId("review-draft-file"), {
      target: { files: [new File(["data"], "work.bin")] },
    });
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByLabelText("Your draft")).toHaveValue("Keep this text.");
    fireEvent.click(button("Review requirements"));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });
});
