"use client";

import {
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ExternalLink, Route } from "lucide-react";
import { StandaloneCheck } from "@/components/standalone-check";
import { reviewEn, reviewZhCN } from "@/components/standalone-check/messages";
import { useLocalizedMessages } from "@/components/locale-provider";
import { LanguageSwitcher } from "@/components/language-switcher";
import {
  MultiAssignmentDashboard,
  type DraftCheckEntry,
  type NewAssignmentMethod,
} from "@/components/multi-assignment-workspace/multi-assignment-dashboard";
import {
  deriveWorkspaceDashboardModel,
  type WorkspaceDashboardProject,
} from "@/components/multi-assignment-workspace/dashboard-model";

import styles from "./multi-assignment-workspace-shell.module.css";

const shellEn = {
  navigation: "Workspace navigation",
  feedback: "Give feedback on GitHub",
  feedbackHint: "Three questions. A GitHub account is required. Posts are public. Leave out coursework and personal details.",
  allAssignments: "All assignments",
  newAssignment: "New assignment",
  leaveIntake: "Leave this assignment? Pasted text, unsaved edits and draft notes will be lost.",
  pendingBlocked:
    "Finish or resolve the pending save before opening another assignment.",
  preferenceFailed:
    "This tab switched assignments, but the last-opened preference could not be saved.",
} as const;

const shellZhCN = {
  navigation: "作业空间导航",
  feedback: "在 GitHub 上反馈",
  feedbackHint: "用三道选择题分享首次体验。需要 GitHub 账号，提交后会公开。请勿提供作业内容或个人信息。",
  allAssignments: "全部作业",
  newAssignment: "新建作业",
  leaveIntake: "离开这份作业？已粘贴的内容、尚未保存的修改和检查笔记都会丢失。",
  pendingBlocked: "请先完成或处理当前作业的待保存内容，再打开另一份作业。",
  preferenceFailed: "本标签页已切换作业，但无法保存上次打开的作业偏好。",
} satisfies { [Key in keyof typeof shellEn]: string };

export interface MultiAssignmentWorkspaceShellProps {
  projects: readonly WorkspaceDashboardProject[];
  currentDate: string;
  workspaceNotice?: ReactNode;
  managementButton?: ReactNode;
  managementPanel?: ReactNode;
  initialSelectedProjectId?: string | null;
  selectedProjectId?: string | null;
  creationMethod?: NewAssignmentMethod | null;
  pendingProjectIds?: readonly string[];
  onNewAssignment: (method: NewAssignmentMethod) => void;
  onSelectionRequested?: (
    projectId: string,
  ) => boolean | Promise<boolean>;
  onSelectionApplied?: (projectId: string) => boolean | Promise<boolean>;
  onDashboardShown?: () => void;
  /** Embedded project pages supply their own focusable title and navigation. */
  projectHasHeading?: boolean;
  renderAssignment: (project: WorkspaceDashboardProject) => ReactNode;
  renderNewAssignment?: (
    method: NewAssignmentMethod,
    onUnsavedChange: (dirty: boolean) => void,
  ) => ReactNode;
}

export function MultiAssignmentWorkspaceShell({
  projects,
  currentDate,
  workspaceNotice,
  managementButton,
  managementPanel,
  initialSelectedProjectId = null,
  selectedProjectId: controlledSelectedProjectId,
  creationMethod = null,
  pendingProjectIds = [],
  onNewAssignment,
  onSelectionRequested,
  onSelectionApplied,
  onDashboardShown,
  projectHasHeading = false,
  renderAssignment,
  renderNewAssignment,
}: MultiAssignmentWorkspaceShellProps) {
  const messages = useLocalizedMessages(shellEn, shellZhCN);
  const review = useLocalizedMessages(reviewEn, reviewZhCN);
  const [checkingDraft, setCheckingDraft] = useState<DraftCheckEntry | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [internalSelectedProjectId, setInternalSelectedProjectId] = useState<string | null>(
    initialSelectedProjectId,
  );
  const selectedProjectId =
    controlledSelectedProjectId === undefined
      ? internalSelectedProjectId
      : controlledSelectedProjectId;
  const [lastAssignmentId, setLastAssignmentId] = useState<string | null>(
    initialSelectedProjectId,
  );
  const [statusKind, setStatusKind] = useState<
    "pending-save" | "preference-failed" | null
  >(null);
  const pendingPreferenceRef = useRef<string | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const previousDetailRef = useRef<string | null>(initialSelectedProjectId);
  const activeProjects = useMemo(
    () => projects.filter((project) => project.state.projectKind !== "none"),
    [projects],
  );
  const selectedProject =
    activeProjects.find((project) => project.projectId === selectedProjectId) ??
    null;
  const effectiveSelectedProjectId = selectedProject?.projectId ?? null;
  const activeDetailKey = checkingDraft ? "standalone" : creationMethod
    ? `new:${creationMethod}`
    : effectiveSelectedProjectId;
  const selectedSummary = selectedProject
      ? deriveWorkspaceDashboardModel([selectedProject], {
        currentDate,
        upNextLimit: 0,
      }).assignments[0] ?? null
    : null;

  useEffect(() => {
    const previous = previousDetailRef.current;
    previousDetailRef.current = activeDetailKey;
    // The example focuses its checklist below the editors, even on a warm load.
    if (activeDetailKey !== previous && checkingDraft !== "example") {
      shellRef.current?.scrollIntoView?.({ block: "start" });
    }
    if (activeDetailKey !== null) {
      detailHeadingRef.current?.focus({ preventScroll: true });
    } else if (previous !== null) {
      const heading = document.querySelector<HTMLElement>(
        "[data-workspace-dashboard-heading]",
      );
      heading?.focus({ preventScroll: true });
    }
  }, [activeDetailKey, checkingDraft]);

  useEffect(() => {
    const projectId = pendingPreferenceRef.current;
    if (projectId === null || projectId !== effectiveSelectedProjectId) return;
    pendingPreferenceRef.current = null;
    let active = true;
    Promise.resolve(onSelectionApplied?.(projectId) ?? true)
      .then((persisted) => {
        if (active && !persisted) setStatusKind("preference-failed");
      })
      .catch(() => {
        if (active) setStatusKind("preference-failed");
      });
    return () => {
      active = false;
    };
  }, [effectiveSelectedProjectId, onSelectionApplied]);

  async function openAssignment(projectId: string) {
    const target = activeProjects.find((project) => project.projectId === projectId);
    if (!target) return;
    const priorProjectId = activeProjects.some(
      (project) => project.projectId === lastAssignmentId,
    )
      ? lastAssignmentId
      : null;
    if (
      priorProjectId !== null &&
      priorProjectId !== projectId &&
      pendingProjectIds.includes(priorProjectId)
    ) {
      setStatusKind("pending-save");
      return;
    }
    let allowed = true;
    try {
      allowed = await Promise.resolve(onSelectionRequested?.(projectId) ?? true);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      setStatusKind("pending-save");
      return;
    }
    setStatusKind(null);
    setLastAssignmentId(projectId);
    pendingPreferenceRef.current = projectId;
    if (controlledSelectedProjectId === undefined) {
      setInternalSelectedProjectId(projectId);
    }
  }

  function showDashboard() {
    if (unsaved && !window.confirm(creationMethod ? messages.leaveIntake : review.leave)) return;
    setUnsaved(false);
    if (checkingDraft) {
      setCheckingDraft(null);
      return;
    }
    pendingPreferenceRef.current = null;
    setStatusKind(null);
    if (controlledSelectedProjectId === undefined) {
      setInternalSelectedProjectId(null);
    }
    onDashboardShown?.();
  }

  return (
    <div className={styles.shell} ref={shellRef}>
      <nav className={styles.topbar} aria-label={messages.navigation}>
        <button type="button" className={styles.brand} onClick={showDashboard}>
          <Route aria-hidden="true" /> RubricTrail
        </button>
        <div className={styles.topbarActions}>
          <LanguageSwitcher compact />
          {selectedProject || creationMethod || checkingDraft ? (
            <button
              type="button"
              className={styles.allAssignments}
              onClick={showDashboard}
            >
              {messages.allAssignments}
            </button>
          ) : null}
          {!checkingDraft && !creationMethod ? managementButton : null}
        </div>
      </nav>
      {/* A save finishing between pointer down and up must not move navigation. */}
      {workspaceNotice}
      {!checkingDraft && !creationMethod ? managementPanel : null}

      {statusKind ? (
        <p className={styles.status} role="status">
          {statusKind === "pending-save"
            ? messages.pendingBlocked
            : messages.preferenceFailed}
        </p>
      ) : null}

      {checkingDraft ? (
        <StandaloneCheck startWithExample={checkingDraft === "example"} onDirtyChange={setUnsaved} />
      ) : selectedProject && !creationMethod && projectHasHeading ? (
        renderAssignment(selectedProject)
      ) : selectedProject || creationMethod ? (
        <section className={styles.detail}>
          <header className={styles.detailHeader}>
            <h1 ref={detailHeadingRef} tabIndex={-1}>
              {creationMethod ? messages.newAssignment : selectedSummary?.title ?? "RubricTrail"}
            </h1>
          </header>
          <div className={styles.detailContent}>
            {creationMethod
              ? renderNewAssignment?.(creationMethod, setUnsaved)
              : selectedProject
                ? renderAssignment(selectedProject)
                : null}
          </div>
        </section>
      ) : (
        <MultiAssignmentDashboard
          projects={activeProjects}
          currentDate={currentDate}
          onOpenAssignment={openAssignment}
          onNewAssignment={onNewAssignment}
          onStartCheck={setCheckingDraft}
        />
      )}
      {!selectedProject && !creationMethod ? (
        <footer className={styles.feedback}>
          <a
            href="https://github.com/Sion612/rubrictrail/issues/new?template=first_use.yml"
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby="first-use-privacy"
          >
            {messages.feedback} <ExternalLink aria-hidden="true" />
          </a>
          <span id="first-use-privacy">{messages.feedbackHint}</span>
        </footer>
      ) : null}
    </div>
  );
}
