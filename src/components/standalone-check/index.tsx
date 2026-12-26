"use client";

import dynamic from "next/dynamic";
import type { UploadedAssignmentSummary } from "@/lib/files/parse-assignment-files";
import type { UploadedProjectDraft } from "@/lib/ui-types";

export interface StandaloneProps {
  startWithExample?: boolean;
  imported?: {
    summary: UploadedAssignmentSummary;
    edits: UploadedProjectDraft;
    ocr: boolean;
    omitted?: number;
  };
  onBack?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const StandaloneCheck = dynamic<StandaloneProps>(
  () => import("./standalone-check").then((module) => module.StandaloneCheckView),
  { ssr: false },
);
