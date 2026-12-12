import {SavedVersionComparison} from './SavedVersionComparison';
import {ChapterOrganizationDialog} from './ChapterOrganizationDialog';
import {prepareChapterOrganization, canApplyChapterOrganization, type ChapterOrganizationPlan} from '@/model/chapter-organization';
import { makeGoalImprovementPolicy } from '@/model/goal-improvement-policy';
import type { GoalImprovementPolicy } from '@/model/types';
import { flushSync } from 'react-dom';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  RiArrowLeftLine, RiArrowRightLine, RiCheckLine, RiCloseLine, RiDownload2Line,
  RiEditLine, RiExpandDiagonalLine, RiFileTextLine, RiHistoryLine, RiQuoteText,
  RiSaveLine, RiSubtractLine, RiTextWrap, RiArrowGoBackLine, RiSparklingLine,
} from '@remixicon/react';
import { Button } from '@/components/base/buttons/button';
import { IconButton } from '@/components/base/buttons/icon-button';
import { Input } from '@/components/base/input/input';
import { Select, SelectItem } from '@/components/base/select/select';
import { Tabs, TabList, Tab, TabPanel } from '@/components/base/tabs/tabs';
import { SegmentedControl, SegmentedControlItem } from '@/components/base/segmented-control/segmented-control';
import {
  acceptPendingEdits, acceptCheckedWholeCandidate, acceptWholeQualityGroups, acceptWholeRevisionCandidate, beginEditing, canAdoptWholeQualityGroups, canAdoptWholeRevisionCandidate, canApplyPendingEdit, characterCount,
  declineWholeQualityCandidate, declineWholeRevisionCandidate, hanCharacterCount, exportManuscript, linkedWholeQualityGroupIds, pendingEdits,
  applyChapterRestore, canApplyChapterRestore, prepareChapterRestore, type ChapterRestorePlan,
  renameVersion, rejectPendingEdits, prepareVersionRestore, canApplyVersionRestore, applyVersionRestore, type VersionRestorePlan, saveEditorVersion, snapshotProject, undoEditing, updateChapter, wholeQualityAdoptionGroups,
} from '@/model/store';
import { manuscriptRevision, runtimeBusy, wholeRevisionDispositionLabel, wholeRevisionRereadPresentation, wholeRevisionRereadReport } from '@/model/runtime';
import type { Chapter, CompareMode, DocMode, PendingEdit, Project, QuoteSource, RuntimeBinding, RuntimeResult } from '@/model/types';
import { getEditStart } from '@/model/revision-anchor';
import { cx } from '@/utils/cx';
import { useWorkspace } from '@/features/context';
import { DialogShell, downloadText, EmptyState, formatDate, TextAreaField } from '@/features/shared';
import { Full15ReviewPanel } from '@/features/Full15ReviewPanel';
import {VersionList} from './VersionList';
import {SavedManuscriptPreview} from './SavedManuscriptPreview';
import {StoredManuscriptHistory} from './StoredManuscriptHistory';
import {VersionLabelEditor} from './VersionLabelEditor';
import {VersionRestorePreview} from './VersionRestorePreview';
import {VersionForkPreview} from './VersionForkPreview';
import {VersionCheckpointPreview} from './VersionCheckpointPreview';
import {VersionExportPreview} from './VersionExportPreview';
import {prepareVersionExport, canExportVersion, renderVersionExport, type VersionExportPlan} from '@/model/version-export';
import {ProjectTitlePreview} from './ProjectTitlePreview';
import {prepareProjectTitle, canApplyProjectTitle, applyProjectTitle, type ProjectTitlePlan} from '@/model/project-title';
import {prepareCheckpoint, canApplyCheckpoint, applyCheckpoint, type CheckpointPlan} from '@/model/version-checkpoint';
import {prepareVersionFork, canApplyVersionFork, appendVersionFork, type VersionForkPlan} from '@/model/version-fork';
import { ChapterRestorePreview } from './ChapterRestorePreview';
import { VersionComparison } from './VersionComparison';
import {SavedVersionReports} from './SavedVersionReports';
import {useIndependentReviewHistory} from './useIndependentReviewHistory';
import { IndependentReviewPanel } from '@/features/IndependentReviewPanel';
import { CandidateRecheckPanel } from '@/features/CandidateRecheckPanel';
import { authorizeCandidateRecheck, candidateChapterSha256, type CandidateRecheckTask } from '@/model/candidate-recheck';
import type { ReviewEvidenceLocation } from '@/model/independent-review-view';
import { countercheckAssessment, countercheckName, crossChapterSummary, crossChapterBoundaryNote } from '@/model/cross-chapter-view';
import { makeWritingGoalInput, writingGoalLabels, type WritingGoalDimension, type WritingGoalsInput } from '@/model/writing-goal-input';
import { RevisionEvidenceDetails } from '@/features/RevisionEvidenceDetails';

interface LocalDraft {
  key: string;
  projectId: string;
  chapterId: string;
  title: string;
  body: string;
  baseTitle: string;
  baseBody: string;
}
interface DeferredAction { run: () => void; onDiscard?: () => void }
interface SelectionAnchor { text: string; start: number; x: number; y: number }

/** Session-only drafts survive navigation, and are deliberately excluded from localStorage. */
const sessionDrafts = new Map<string, LocalDraft>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', event => {
    if (sessionDrafts.size) { event.preventDefault(); event.returnValue = ''; }
  });
}
const draftKey = (projectId: string, chapterId: string) => JSON.stringify([projectId, chapterId]);
const makeDraft = (projectId: string, chapter: Chapter): LocalDraft => ({
  key: draftKey(projectId, chapter.id), projectId, chapterId: chapter.id,
  title: chapter.title, body: chapter.body, baseTitle: chapter.title, baseBody: chapter.body,
});
const differs = (left: Pick<Chapter, 'title' | 'body'>, right: Pick<Chapter, 'title' | 'body'>) =>
  left.title !== right.title || left.body !== right.body;

export interface ManuscriptPanelProps { projectId: string; onQuote: (text: string, source?: QuoteSource) => void; onWholeRevision?: (instruction: string, writingGoals?: WritingGoalsInput, goalImprovementPolicy?: GoalImprovementPolicy) => void; savedLabel?: string; progress?: ReactNode }

export function ManuscriptPanel({ projectId, onQuote, onWholeRevision, savedLabel = '已保存到本机', progress }: ManuscriptPanelProps) {
  const { state } = useWorkspace();
  const project = state.projects.find(item => item.id === projectId);
  useEffect(() => {
    for (const [key, draft] of sessionDrafts) {
      if (!state.projects.some(item => item.id === draft.projectId)) sessionDrafts.delete(key);
    }
  }, [state.projects]);
  if (!project) return null;
  if (!project.chapters.length && project.versions.length) return <StoredManuscriptHistory key={projectId} project={project}/>;
  if (!project.chapters.length) return <div className="tw-manuscript"><EmptyState icon={<RiFileTextLine className="size-8 text-tw-warm" />} title="故事正在酝酿" description="文稿完成后，会在这里展开。" /></div>;
  return <ManuscriptContent key={projectId} project={project} onQuote={onQuote} onWholeRevision={onWholeRevision} savedLabel={savedLabel} progress={progress} />;
}

function ManuscriptContent({ project, onQuote, onWholeRevision, savedLabel, progress }: { project: Project; onQuote: (text: string, source?: QuoteSource) => void; onWholeRevision?: (instruction: string, writingGoals?: WritingGoalsInput, goalImprovementPolicy?: GoalImprovementPolicy) => void; savedLabel: string; progress?: ReactNode }) {
  const { state, update, notify, organizeChapters } = useWorkspace();
  const chapter = project.chapters[project.selectedChapter] || project.chapters[0];
  const key = draftKey(project.id, chapter.id);
  const [draft, setDraft] = useState<LocalDraft>(() => sessionDrafts.get(key) || makeDraft(project.id, chapter));
  const [selection, setSelection] = useState<SelectionAnchor | null>(null);
  const history = useIndependentReviewHistory(project.id);
  const [dialog, setDialog] = useState<'versions' | 'report-version' | 'project-title' | 'chapter-organization' | 'export' | 'unsaved' | 'conflict' | 'whole-request' | 'whole-candidate' | null>(null);
  const [organizationPlan, setOrganizationPlan] = useState<ChapterOrganizationPlan | null>(null);
  const [titlePlan, setTitlePlan] = useState<ProjectTitlePlan | null>(null);
  const [wholeInstruction, setWholeInstruction] = useState('');
  const [assessGoalIncrement, setAssessGoalIncrement] = useState(false);
  const [useWritingGoal, setUseWritingGoal] = useState(false);
  const [writingGoalDimension, setWritingGoalDimension] = useState<WritingGoalDimension>('emotion');
  const [writingGoalText, setWritingGoalText] = useState('');
  const [writingGoalBoundary, setWritingGoalBoundary] = useState('');
  const [deferred, setDeferred] = useState<DeferredAction | null>(null);
  const [reportTarget, setReportTarget] = useState<{versionId: string; reportId: string} | null>(null);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [wholeRestorePlan, setWholeRestorePlan] = useState<VersionRestorePlan | null>(null);
  const [forkPlan, setForkPlan] = useState<VersionForkPlan | null>(null);
  const [checkpointPlan, setCheckpointPlan] = useState<CheckpointPlan | null>(null);
  const [versionExportPlan, setVersionExportPlan] = useState<VersionExportPlan | null>(null);
  const [restorePlan, setRestorePlan] = useState<ChapterRestorePlan | null>(null);
  const [versionCompare, setVersionCompare] = useState(false);
  const [acceptingIds, setAcceptingIds] = useState<string[] | null>(null);
  const [qualitySelectedGroupIds, setQualitySelectedGroupIds] = useState<string[]>([]);
  const [reviewLocation, setReviewLocation] = useState<ReviewEvidenceLocation | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const activeDraft = draft.key === key ? draft : sessionDrafts.get(key) || makeDraft(project.id, chapter);
  const hasUnsavedDraft = differs(activeDraft, chapter);
  const titleEditBlocked = hasUnsavedDraft || runtimeBusy(project) || [...sessionDrafts.values()].some(draft => draft.projectId === project.id);
  const draftChanged = activeDraft.title !== activeDraft.baseTitle || activeDraft.body !== activeDraft.baseBody;
  const baselineChapter = project.editorBaseline?.find(item => item.id === chapter.id);
  const canUndo = draftChanged || Boolean(baselineChapter && differs(baselineChapter, chapter));
  const allPending = pendingEdits(project);
  const organizationEntryBlocked = !organizeChapters || titleEditBlocked || allPending.length > 0 || project.messages.some(message => message.turnStatus === 'running');
  const organizationBlocked = organizationEntryBlocked || (organizationPlan !== null && !canApplyChapterOrganization(project, organizationPlan));
  const chapterPending = allPending.filter(edit => edit.chapterId === chapter.id);
  const chapterSuggestions = project.pendingEdits.filter(edit => edit.chapterId === chapter.id);
  const selectedVersion = versionId === null ? project.versions.at(-1) : project.versions.find(version => version.id === versionId);
  const versionDialogOpen = dialog === 'versions' || dialog === 'report-version';
  const versionExportPreview = versionDialogOpen ? versionExportPlan : null;
  const preview = dialog === 'versions' ? restorePlan : null;
  const wholePreview = dialog === 'versions' ? wholeRestorePlan : null;
  const forkPreview = dialog === 'versions' ? forkPlan : null;
  const checkpointPreview = dialog === 'versions' ? checkpointPlan : null;
  const restoreBlocked = preview !== null && (sessionDrafts.has(draftKey(project.id, preview.current.id)) ||
    !canApplyChapterRestore(project, preview));
  const wholeMode = project.runtime?.request.revisionMode;
  const wholeTask = wholeMode === 'whole-manuscript-v1' || wholeMode === 'whole-manuscript-v2' ? project.runtime?.task : undefined;
  const wholeResult = wholeTask?.result?.wholeRevision ? wholeTask.result : undefined;
  const wholeRereadReport = wholeRevisionRereadReport(wholeResult?.wholeRevision);
  const candidateSourceChanged = Boolean(project.runtime && (manuscriptRevision(project) !== project.runtime.request.baseRevision ||
    JSON.stringify({title: project.title, chapters: project.chapters}) !== JSON.stringify(project.runtime.baseManuscript)));
  const importedSourceChanged = Boolean(project.importedBaseline && project.importedBaseline.baseRevision !== manuscriptRevision(project));
  const wholeReady = wholeMode === 'whole-manuscript-v1' && project.runtime?.resultDisposition === 'whole-revision-candidate';
  const qualityReady = wholeMode === 'whole-manuscript-v2' && project.runtime?.resultDisposition === 'whole-quality-groups';
  const qualityGroups = wholeMode === 'whole-manuscript-v2' ? wholeQualityAdoptionGroups(wholeResult) : [];
  const wholeAdoptable = canAdoptWholeRevisionCandidate(project);
  const qualityAdoptable = canAdoptWholeQualityGroups(project, qualitySelectedGroupIds);
  const typography = { '--manuscript-font-size': `${state.settings.fontSize}px` } as CSSProperties;

  function mutate(recipe: (item: Project) => void) {
    update(next => { const item = next.projects.find(candidate => candidate.id === project.id); if (item) recipe(item); });
  }

  useEffect(() => {
    const saved = sessionDrafts.get(key);
    setDraft(current => {
      if (current.key !== key) return saved || makeDraft(project.id, chapter);
      // Only an explicit session draft is unsaved. Autosaved text follows the latest
      // chapter and its baseline, including a subsequently accepted runtime revision.
      if (!saved) return makeDraft(project.id, chapter);
      return current;
    });
  }, [key, chapter.title, chapter.body, project.id]);

  useEffect(() => { setSelection(null); scrollRef.current?.scrollTo({ top: 0 }); }, [key, project.docMode]);

  useEffect(() => {
    if (!reviewLocation || reviewLocation.chapterId !== chapter.id || project.docMode !== 'read') return;
    const frame = window.requestAnimationFrame(() => {
      if (chapter.body.slice(reviewLocation.start, reviewLocation.start + reviewLocation.quote.length) !== reviewLocation.quote) { notify('引文与当前固定版本不一致，未移动正文。'); setReviewLocation(null); return; }
      const root = panelRef.current?.querySelector<HTMLElement>('.tw-manuscript-prose');
      if (!root) return;
      const locate = (offset: number) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let remaining = offset; let node = walker.nextNode();
        while (node) { const length = node.textContent?.length ?? 0; if (remaining <= length) return { node, offset: remaining }; remaining -= length; node = walker.nextNode(); }
        return null;
      };
      const start = locate(reviewLocation.start), end = locate(reviewLocation.start + reviewLocation.quote.length);
      if (!start || !end) { notify('原文位置暂时无法显示。'); setReviewLocation(null); return; }
      const range = document.createRange(); range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset);
      const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
      const scroll = scrollRef.current, rect = range.getBoundingClientRect();
      if (scroll) { const container = scroll.getBoundingClientRect(); scroll.scrollTop += rect.top - container.top - 72; }
      notify(`已定位到${chapter.title}的位置 ${reviewLocation.start}。`); setReviewLocation(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [reviewLocation, chapter.id, chapter.title, chapter.body, project.docMode, notify]);

  useEffect(() => {
    if (wholeMode !== 'whole-manuscript-v2') { setQualitySelectedGroupIds([]); return; }
    const preferred = qualityGroups.filter(group => group.recommended && group.eligible).flatMap(group => linkedWholeQualityGroupIds(wholeResult, group.id));
    setQualitySelectedGroupIds([...new Set(preferred)]);
  }, [wholeTask?.id]);

  useEffect(() => {
    function readSelection() {
      if (project.docMode === 'edit') return;
      const native = window.getSelection();
      if (!native || native.isCollapsed || !native.rangeCount || !panelRef.current) { setSelection(null); return; }
      const range = native.getRangeAt(0);
      const raw = native.toString();
      const text = raw.trim();
      const startElement = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement;
      const prose = startElement?.closest<HTMLElement>('.tw-manuscript-prose');
      if (!prose || !panelRef.current.contains(prose) || !prose.contains(range.commonAncestorContainer)) { setSelection(null); return; }
      const source = startElement?.closest<HTMLElement>('[data-source-start]');
      if (!text || !source || !prose.contains(source)) { setSelection(null); return; }
      // Inserted suggestions are not source text, even if they happen to repeat an old sentence.
      if ([...prose.querySelectorAll('ins')].some(inserted => range.intersectsNode(inserted))) { setSelection(null); return; }
      const prefix = document.createRange();
      prefix.selectNodeContents(source); prefix.setEnd(range.startContainer, range.startOffset);
      const start = Number(source.dataset.sourceStart) + prefix.toString().length + raw.length - raw.trimStart().length;
      if (!Number.isSafeInteger(start) || start < 0 || chapter.body.slice(start, start + text.length) !== text) { setSelection(null); return; }
      const rect = range.getBoundingClientRect();
      const panel = panelRef.current.getBoundingClientRect();
      setSelection({ text, start, x: Math.max(128, Math.min(panel.width - 128, rect.left - panel.left + rect.width / 2)), y: Math.max(72, Math.min(panel.height - 112, rect.top - panel.top - 52)) });
    }
    document.addEventListener('selectionchange', readSelection);
    return () => document.removeEventListener('selectionchange', readSelection);
  }, [chapter.body, project.docMode, project.compare]);

  function changeDraft(field: 'title' | 'body', value: string) {
    const next = { ...activeDraft, [field]: value };
    setDraft(next);
    if (state.settings.autoSave) {
      sessionDrafts.delete(key);
      // If autosave was just enabled, keep both fields of the former local draft.
      mutate(item => { updateChapter(item, chapter.id, { title: next.title, body: next.body }); });
    } else if (differs(next, chapter)) sessionDrafts.set(key, next);
    else sessionDrafts.delete(key);
  }

  function commitDraft(force = false): boolean {
    const sourceMoved = (chapter.title !== activeDraft.baseTitle || chapter.body !== activeDraft.baseBody) && differs(activeDraft, chapter);
    if (sourceMoved && !force) { setDialog('conflict'); return false; }
    const changed = hasUnsavedDraft || Boolean(project.editorBaseline && JSON.stringify(project.editorBaseline) !== JSON.stringify(project.chapters));
    if (changed) mutate(item => {
      if (sourceMoved) snapshotProject(item, '保存草稿前的当前稿');
      updateChapter(item, chapter.id, { title: activeDraft.title, body: activeDraft.body });
      saveEditorVersion(item);
    });
    sessionDrafts.delete(key);
    setDraft({ ...activeDraft, baseTitle: activeDraft.title, baseBody: activeDraft.body });
    if (changed) notify('已保存为新版本，旧稿仍可回看。');
    return true;
  }

  function guard(action: DeferredAction) {
    if (hasUnsavedDraft) { sessionDrafts.set(key, activeDraft); setDeferred(action); setDialog('unsaved'); return; }
    if (project.docMode === 'edit') mutate(item => { saveEditorVersion(item); });
    action.run();
  }

  function discardAndContinue() {
    const action = deferred;
    sessionDrafts.delete(key);
    setDraft(makeDraft(project.id, chapter));
    setDeferred(null); setDialog(null);
    (action?.onDiscard || action?.run)?.();
  }

  function saveAndContinue(force = false) {
    if (!commitDraft(force)) return;
    const action = deferred;
    setDeferred(null); setDialog(null); action?.run();
  }

  function changeMode(mode: DocMode) {
    guard({ run: () => {
      setSelection(null);
      if (mode === 'edit') {
        setDraft(sessionDrafts.get(key) || makeDraft(project.id, chapter));
        mutate(item => beginEditing(item));
      } else mutate(item => { item.docMode = mode; });
    } });
  }

  function changeChapter(id: string) {
    const index = project.chapters.findIndex(item => item.id === id);
    if (index < 0 || index === project.selectedChapter) return;
    guard({ run: () => mutate(item => { item.selectedChapter = index; }) });
  }

  function locateReviewEvidence(location: ReviewEvidenceLocation, revision: string) {
    if (hasUnsavedDraft) { notify('请先保存当前草稿，再离开本章查看评阅证据。'); return; }
    if (revision !== manuscriptRevision(project)) { notify('这条证据属于旧版稿件，请从版本记录查看对应正文。'); return; }
    const index = project.chapters.findIndex(item => item.id === location.chapterId);
    const target = project.chapters[index];
    if (!target || target.body.slice(location.start, location.start + location.quote.length) !== location.quote) { notify('引文位置与当前稿件不一致，旧报告仍保留。'); return; }
    setReviewLocation(location); mutate(item => { item.selectedChapter = index; item.docMode = 'read'; });
  }

  function sendQuote() {
    if (!selection) return;
    const quoted = selection.text;
    const run = () => {
      setSelection(null); window.getSelection()?.removeAllRanges();
      mutate(item => { item.docExpanded = false; }); onQuote(quoted, { chapterId: chapter.id, start: selection.start });
    };
    guard({ run, onDiscard: () => {
      if (chapter.body.slice(selection.start, selection.start + quoted.length) === quoted) run(); else { setSelection(null); notify('已舍弃草稿，请重新选取原稿文字。'); }
    } });
  }

  function undoDraft() {
    if (state.settings.autoSave && baselineChapter) {
      mutate(item => { undoEditing(item); });
      setDraft(makeDraft(project.id, baselineChapter));
    } else setDraft(makeDraft(project.id, chapter));
    sessionDrafts.delete(key); setSelection(null); notify('已撤销本次编辑。');
  }

  function locateReportVersion(id: string, reportId: string) {
    if (hasUnsavedDraft || !project.versions.some(version => version.id === id)) return;
    setReportTarget({versionId: id, reportId});
    setVersionId(id);
    setVersionCompare(false);
    setVersionExportPlan(null);
    setDialog('report-version');
  }

  function renameSavedVersion(id: string, label: string, expectedLabel: string): boolean {
    let renamed = false;
    flushSync(() => mutate(item => { renamed = renameVersion(item, id, label, expectedLabel); }));
    if (renamed) notify('存稿名称已保存。');
    return renamed;
  }

  function previewChapterRestore(chapterId: string) {
    if (dialog !== 'versions' || !selectedVersion) return;
    if (sessionDrafts.has(draftKey(project.id, chapterId))) {
      notify('请先保存或撤回这一章的草稿。');
      return;
    }
    const plan = prepareChapterRestore(project, selectedVersion.id, chapterId);
    if (!plan) { notify('这一章当前无法恢复，请重新选择存稿。'); return; }
    setVersionId(selectedVersion.id);
    setRestorePlan(plan);
  }

  function confirmChapterRestore() {
    if (!preview || restoreBlocked) return;
    let applied = false;
    // Check the state actually committed by React before closing the preview or reporting success.
    flushSync(() => mutate(item => {
      if (!sessionDrafts.has(draftKey(item.id, preview.current.id))) applied = applyChapterRestore(item, preview);
    }));
    if (!applied) { notify('稿件已更新，请重新核对这一章。'); return; }
    setRestorePlan(null);
    setDialog(null);
    notify(`已恢复「${preview.source.title}」，恢复前的整稿已存入版本记录。`);
  }

  function previewVersionRestore() {
    if (dialog !== 'versions' || !selectedVersion) return;
    const plan = prepareVersionRestore(project, selectedVersion.id);
    if (!plan) { notify('这份存稿当前无法恢复，请重新选择。'); return; }
    setVersionId(selectedVersion.id);
    setWholeRestorePlan(plan);
  }

  function confirmVersionRestore() {
    if (!wholePreview) return;
    let applied = false;
    flushSync(() => mutate(item => {
      if (![...sessionDrafts.values()].some(draft => draft.projectId === item.id)) {
        applied = applyVersionRestore(item, wholePreview);
      }
    }));
    if (!applied) { notify('稿件或待审意见已更新，请重新核对。'); return; }
    const restored = wholePreview.source.chapters[Math.max(0, Math.min(project.selectedChapter, wholePreview.source.chapters.length - 1))];
    setDraft(makeDraft(project.id, restored));
    setSelection(null);
    setWholeRestorePlan(null);
    setDialog(null);
    notify('已恢复整稿，恢复前的正文已保存在版本记录。');
  }

  function previewVersionFork() {
    if (dialog !== 'versions' || !selectedVersion) return;
    const plan = prepareVersionFork(project, selectedVersion.id);
    if (!plan) { notify('这份存稿无法用于新建作品，请重新选择。'); return; }
    setVersionId(selectedVersion.id);
    setForkPlan(plan);
  }

  function confirmVersionFork(title: string, chapterIds?: readonly string[]): boolean {
    if (!forkPreview) return false;
    let newId: string | null = null;
    flushSync(() => update(next => { newId = appendVersionFork(next, forkPreview, title, chapterIds); }));
    if (!newId) return false;
    notify('已从所选存稿新建作品，原作品保持不变。');
    return true;
  }

  function openChapterOrganization() {
    if (organizationEntryBlocked) return;
    const plan = prepareChapterOrganization(project);
    if (!plan) { notify('当前稿件暂不能整理章节，请先核对稿件、待审修改和任务状态。'); return; }
    setOrganizationPlan(plan);
    setDialog('chapter-organization');
  }

  function confirmChapterOrganization(chapters: Chapter[]): {ok: boolean; error?: string} {
    if (!organizationPlan || dialog !== 'chapter-organization' || organizationBlocked || !organizeChapters ||
      [...sessionDrafts.values()].some(item => item.projectId === project.id)) {
      return {ok: false, error: '稿件或编辑状态已变化，请取消后重新打开章节整理。'};
    }
    const result = organizeChapters(organizationPlan, chapters);
    if (!result.ok) return result;
    setOrganizationPlan(null); setDialog(null);
    setSelection(null); setReviewLocation(null);
    notify('章节整理已保存，整理前后的完整稿件可在版本记录中查看。');
    return {ok: true};
  }

  function openProjectTitle() {
    if (titleEditBlocked) return;
    const plan = prepareProjectTitle(project);
    if (!plan) { notify('当前稿件暂不能改名，请先核对正文与任务状态。'); return; }
    setTitlePlan(plan);
    setDialog('project-title');
  }

  function confirmProjectTitle(title: string): boolean {
    if (!titlePlan || dialog !== 'project-title') return false;
    let applied = false;
    flushSync(() => mutate(item => {
      if (![...sessionDrafts.values()].some(draft => draft.projectId === item.id)) applied = applyProjectTitle(item, titlePlan, title);
    }));
    if (!applied) return false;
    setTitlePlan(null); setDialog(null);
    notify('书名已修改，改名前后的稿件已保存在版本记录。');
    return true;
  }

  function previewCheckpoint() {
    if (dialog !== 'versions') return;
    const plan = prepareCheckpoint(project);
    if (!plan) { notify('当前稿件无法保存存稿，请先核对正文。'); return; }
    setCheckpointPlan(plan);
  }

  function confirmCheckpoint(label: string): boolean {
    if (!checkpointPreview) return false;
    let applied = false;
    flushSync(() => mutate(item => {
      if (![...sessionDrafts.values()].some(draft => draft.projectId === item.id)) applied = applyCheckpoint(item, checkpointPreview, label);
    }));
    if (!applied) return false;
    setVersionId(checkpointPreview.versionId);
    setVersionCompare(false);
    setCheckpointPlan(null);
    notify('已保存命名存稿，待审意见和旧存稿仍保留。');
    return true;
  }

  function previewVersionExport() {
    if (!selectedVersion || !versionDialogOpen) return;
    const plan = prepareVersionExport(project, selectedVersion.id);
    if (!plan) { notify('这份存稿信息不完整，暂不能导出。'); return; }
    setVersionId(plan.version.id);
    setVersionExportPlan(plan);
  }

  function downloadSavedVersion(format: 'txt' | 'md' | 'html', missingTitle?: string, chapterIds?: readonly string[]): boolean {
    if (!versionExportPreview || selectedVersion?.id !== versionExportPreview.version.id) return false;
    const result = renderVersionExport(project, versionExportPreview, format, missingTitle, chapterIds);
    if (!result) return false;
    try { downloadText(result.filename, result.text, format === 'html' ? 'text/html;charset=utf-8' : undefined); }
    catch { return false; }
    notify('已请求下载所选存稿。');
    return true;
  }

  function openVersions() {
    const action = { run: () => { setRestorePlan(null); setWholeRestorePlan(null); setForkPlan(null); setCheckpointPlan(null); setVersionExportPlan(null); setVersionId(null); setVersionCompare(false); setDialog('versions'); } };
    // Browsing saved text is read-only. Unsaved local drafts still require an explicit choice.
    if (hasUnsavedDraft) guard(action);
    else action.run();
  }

  function openWholeRevision() {
    if (runtimeBusy(project)) { notify('已有创作任务正在运行，请等待或取消后再发起整稿修订。'); return; }
    if (allPending.length) { notify('请先采纳或保留现有修改建议，再发起整稿修订。'); return; }
    guard({ run: () => { setWholeInstruction(''); setDialog('whole-request'); } });
  }

  function adoptWholeRevision() {
    let adopted = false;
    mutate(item => { adopted = acceptWholeRevisionCandidate(item); });
    if (adopted) { setDialog(null); notify('已整体采纳整稿候选，采纳前原稿已保存在版本记录。'); }
    else notify('当前稿件已变化，整稿候选未应用。请保留当前稿并重新发起整稿修订。');
  }

  function keepWholeOriginal() {
    mutate(item => { if (wholeMode === 'whole-manuscript-v2') declineWholeQualityCandidate(item); else declineWholeRevisionCandidate(item); });
    setDialog(null); notify('已保留当前原稿；候选仍可从任务结果查看。');
  }

  function toggleQualityGroup(groupId: string) {
    const linked = linkedWholeQualityGroupIds(wholeResult, groupId);
    if (!linked.length || linked.some(id => qualityGroups.find(group => group.id === id)?.eligible === false)) return;
    setQualitySelectedGroupIds(current => linked.some(id => current.includes(id)) ? current.filter(id => !linked.includes(id)) : [...new Set([...current, ...linked])]);
  }

  function adoptQualityGroups() {
    let adopted = false;
    mutate(item => { adopted = acceptWholeQualityGroups(item, qualitySelectedGroupIds); });
    if (adopted) {
      const mixed = qualitySelectedGroupIds.length < qualityGroups.length;
      setDialog(null); notify(mixed ? '已采纳所选修订组；混合稿不继承完整候选的复读结论，仍需复核。' : '已采纳全部修订组，采纳前原稿已保存在版本记录。');
    } else notify('当前稿件已变化、关联组未完整选择，或候选绑定无效；没有覆盖原稿。');
  }

  async function adoptCheckedCandidate(check: CandidateRecheckTask) {
    const task = project.runtime?.task;
    if (!task?.result || task.id !== check.sourceTaskId || hasUnsavedDraft) throw new Error('当前候选或编辑稿已变化，请重新查看。');
    const frozenCandidateJSON = JSON.stringify(task.result.chapters);
    const candidateSha256 = await candidateChapterSha256(task.result.chapters);
    if (candidateSha256 !== check.candidateSha256) throw new Error('候选哈希与复查记录不一致。');
    const authorized = await authorizeCandidateRecheck(check.id, project.id, task.id);
    let adopted = false;
    mutate(item => { adopted = acceptCheckedWholeCandidate(item, authorized, candidateSha256, frozenCandidateJSON); });
    if (!adopted) throw new Error('当前原稿、来源任务或复查版本已变化，候选没有覆盖正文。');
    setDialog(null); notify('已明确选择完整候选；采纳前原稿和复查身份已保存。事实通过不代表文学质量通过。');
  }

  useEffect(() => {
    if (!acceptingIds) return;
    const accepted = project.pendingEdits.filter(edit => acceptingIds.includes(edit.id) && edit.status === 'accepted').length;
    const skipped = acceptingIds.length - accepted;
    notify(accepted ? `已采纳 ${accepted} 处修改，采纳前的稿件已保留。${skipped ? `另有 ${skipped} 处原文已变化，未应用。` : ''}` : '原文已变化，本次没有应用修改。请保留当前稿后重新提出建议。');
    setAcceptingIds(null);
  }, [acceptingIds, project.pendingEdits, notify]);

  function accept(ids?: string[]) {
    const requested = allPending.filter(edit => !ids || ids.includes(edit.id));
    const valid = requested.filter(edit => canApplyPendingEdit(edit, project.chapters.find(item => item.id === edit.chapterId)));
    if (!valid.length) { notify('原文已变化，请保留当前稿后重新提出建议。'); return; }
    setAcceptingIds(requested.map(edit => edit.id));
    mutate(item => { acceptPendingEdits(item, ids); });
  }

  function reject(ids?: string[]) {
    const total = allPending.filter(edit => !ids || ids.includes(edit.id)).length;
    mutate(item => { rejectPendingEdits(item, ids); }); notify(`已保留 ${total} 处原文。`);
  }

  const chapterPicker = <div className="tw-manuscript-chapter-picker">
    <Select aria-label="选择章节" selectedKey={chapter.id} onSelectionChange={value => changeChapter(String(value))} className="min-w-0 flex-1" triggerClassName="w-full bg-tw-glass" popoverClassName="tw-manuscript-chapter-popover">
      {project.chapters.map(item => <SelectItem key={item.id} id={item.id} textValue={item.title}>{item.title}</SelectItem>)}
    </Select>
    <span className="shrink-0 text-caption-1-regular text-text-tertiary">{String(project.selectedChapter + 1).padStart(2, '0')} / {String(project.chapters.length).padStart(2, '0')}</span>
  </div>;

  function manuscriptArticle(mode: CompareMode | 'read') {
    return <article className="tw-manuscript-article">
      <h3 className="font-story text-title-1-medium text-text-primary">{chapter.title}</h3>
      <div className="tw-manuscript-prose text-manuscript" data-testid="manuscript-prose" data-source-start={mode === 'read' ? 0 : undefined}>{mode === 'read' ? chapter.body : <DiffBody chapter={chapter} edits={chapterPending} mode={mode} />}</div>
      <div className="tw-manuscript-end" aria-hidden="true" />
    </article>;
  }

  const navigation = <div className="tw-manuscript-chapter-navigation">
    <Button variant="ghost" size="small" leadingIcon={RiArrowLeftLine} disabled={project.selectedChapter === 0} onClick={() => changeChapter(project.chapters[project.selectedChapter - 1].id)}>上一章</Button>
    <Button variant="ghost" size="small" trailingIcon={RiArrowRightLine} disabled={project.selectedChapter >= project.chapters.length - 1} onClick={() => changeChapter(project.chapters[project.selectedChapter + 1].id)}>下一章</Button>
  </div>;

  return <section ref={panelRef} className="tw-manuscript" aria-label="文稿工作区" style={typography}>
    <header className="tw-manuscript-header"><span className="flex items-center gap-2 text-body-regular text-text-secondary"><RiFileTextLine className="size-4 text-tw-warm" />文稿</span>
      <div className="flex items-center gap-1">
        <IconButton icon={project.docExpanded ? RiSubtractLine : RiExpandDiagonalLine} aria-label={project.docExpanded ? '退出专注阅读' : '专注阅读'} title={project.docExpanded ? '退出专注阅读' : '专注阅读'} onClick={() => mutate(item => { item.docExpanded = !item.docExpanded; })} />
        <Button variant="ghost" size="small" leadingIcon={progress ? RiArrowLeftLine : RiCloseLine} aria-label={progress ? '返回对话' : '收起文稿'} onClick={() => guard({ run: () => mutate(item => { item.docOpen = false; item.docClosedByUser = true; item.docExpanded = false; }) })}>{progress ? '返回对话' : '收起文稿'}</Button>
      </div>
    </header>
    {project.importedBaseline?.provenance === 'whole_revision_source' && <div className="mx-5 mt-3 rounded-xl border border-border-button-default bg-tw-glass p-3" role="status">
      <p className="text-body-2-medium">{importedSourceChanged ? `来源存稿《${project.importedBaseline.title}》 · 原稿检查未完成` : '原始全文 · 原稿检查未完成'}</p>
      <p className="mt-1 text-caption-1-regular text-text-secondary">原始全文来自整稿修订保存的输入快照，已单独保存在版本记录中。原稿的检查未完成状态和失败任务仍保留；候选需要另行查看并明确选择。</p>
      {importedSourceChanged && <p className="mt-1 text-caption-1-regular text-text-secondary">当前书名或正文已变化，以上信息仅对应来源存稿。请在版本记录中查看原始全文。</p>}
      <details className="mt-2 text-caption-1-regular text-text-tertiary"><summary className="cursor-pointer">原稿来源与校验信息</summary>
        <dl className="mt-2 break-all"><dt>来源类型</dt><dd>{project.importedBaseline.provenance}</dd><dt>来源任务</dt><dd>{project.importedBaseline.sourceTaskId}</dd><dt>原稿 SHA-256</dt><dd>{project.importedBaseline.sourceManuscriptSha256}</dd></dl>
      </details>
    </div>}
    <div className="tw-manuscript-book-heading"><h2 className="font-story text-display-4-regular text-text-primary">{project.title}</h2>
      <div className="my-2 flex flex-wrap items-center gap-2"><Button variant="ghost" size="small" leadingIcon={RiEditLine} disabled={titleEditBlocked} onClick={openProjectTitle}>修改书名</Button>
        {titleEditBlocked && <p className="text-caption-1-regular text-text-secondary">{runtimeBusy(project) ? '任务结束或取消后可修改书名。' : '请先保存或舍弃未保存的草稿，再修改书名。'}</p>}</div>
      <div className="flex flex-wrap items-center gap-2 text-caption-1-regular text-text-tertiary"><span>{project.chapters.length} 章</span><span>·</span><span>{hanCharacterCount(project.chapters.map(item => item.body).join('')).toLocaleString()} 汉字</span><span>·</span><span aria-live="polite">{hasUnsavedDraft ? '有未保存的修改' : savedLabel}</span><span className="tw-manuscript-demo">本机稿件</span></div>
    </div>
    {progress}
    <IndependentReviewPanel project={project} hasUnsavedDraft={hasUnsavedDraft} onLocate={locateReviewEvidence} history={history} onLocateVersion={locateReportVersion} />
    <Full15ReviewPanel project={project} hasUnsavedDraft={hasUnsavedDraft} onLocate={locateReviewEvidence} />
    {project.runtime?.task?.result?.deepReference && <DeepReferenceDetails value={project.runtime.task.result.deepReference} />}
    {wholeResult && <section className="mx-5 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-button-default bg-tw-glass p-4" aria-label="整稿修订候选">
      <div className="min-w-0 flex-1"><p className="text-body-medium">{candidateSourceChanged && (qualityReady || wholeReady) ? '旧稿候选 · 当前稿件已变化' : qualityReady ? `${qualityGroups.length} 个修订组待确认` : wholeReady ? '整稿修订候选待确认' : project.runtime?.resultDisposition === 'partially-applied' ? '已采纳部分修订组' : project.runtime?.resultDisposition === 'applied' ? '整稿候选已采纳' : project.runtime?.resultDisposition === 'declined' ? '已保留原稿' : '整稿修订结果已保留'}</p><p className="mt-1 text-caption-1-regular text-text-secondary">候选生成、检查和用户采纳分别记录；查看候选不会修改当前正文。</p>{wholeMode === 'whole-manuscript-v2' ? <p className="mt-1 text-caption-1-regular text-text-secondary">关联修订组必须一起选择；混合采纳后需重新复核所选组合。</p> : <p className="mt-1 text-caption-1-regular text-text-secondary">复读报告提出：新增疑问 {wholeRereadReport.introducedIssueCount} 项 · 未充分支持修改 {wholeRereadReport.unsupportedChangeCount} 项。</p>}</div>
      <Button variant="secondary" size="small" onClick={() => setDialog('whole-candidate')}>查看候选与原稿</Button>
    </section>}
    <Tabs selectedKey={project.docMode} onSelectionChange={value => changeMode(String(value) as DocMode)} className="tw-manuscript-tabs gap-0">
      <div className="tw-manuscript-mode-row"><TabList aria-label="文稿模式" className="tw-manuscript-mode-list"><Tab id="read">阅读</Tab><Tab id="edit">编辑</Tab><Tab id="review" count={allPending.length || undefined}>审阅</Tab></TabList>
        <div className="tw-manuscript-tools"><Button variant="ghost" size="small" disabled={organizationEntryBlocked} onClick={openChapterOrganization}>整理章节</Button><Button variant="ghost" size="small" leadingIcon={RiSparklingLine} disabled={!onWholeRevision || runtimeBusy(project) || Boolean(allPending.length)} onClick={openWholeRevision}>整稿修订</Button><IconButton icon={RiHistoryLine} aria-label="版本记录" title="版本记录" onClick={openVersions} /><IconButton icon={RiDownload2Line} aria-label="导出稿件" title="导出稿件" onClick={() => guard({ run: () => setDialog('export') })} /></div>
      </div>
      {organizationEntryBlocked && <p className="px-4 text-caption-1-regular text-text-secondary">整理章节前，请先保存或撤销未保存编辑，处理待审修改，并等待写作任务结束。</p>}
      {chapterPicker}
      {project.docMode === 'edit' && <div className="tw-manuscript-edit-status"><span className="flex items-center gap-2"><RiEditLine className="size-4" />{state.settings.autoSave ? '正在编辑 · 修改自动保存' : '手动保存 · 草稿暂存于当前会话'}</span><Button variant="ghost" size="xs" leadingIcon={RiArrowGoBackLine} disabled={!canUndo} onClick={undoDraft}>撤销本次</Button></div>}
      {project.docMode === 'review' && <div className="tw-manuscript-review-status"><span className="text-body-2-medium text-tw-warm">{allPending.length ? `${allPending.length} 处修改待确认` : '所有修改已处理'}</span>
        <SegmentedControl aria-label="审阅对照方式" selectedKeys={new Set([project.compare])} onSelectionChange={keys => { const mode = Array.from(keys)[0]; if (mode) mutate(item => { item.compare = String(mode) as CompareMode; }); }}>
          <SegmentedControlItem id="after">修改后</SegmentedControlItem><SegmentedControlItem id="diff">对比</SegmentedControlItem><SegmentedControlItem id="before">原稿</SegmentedControlItem>
        </SegmentedControl>
        {allPending.length > 0 && <div className="tw-manuscript-review-all"><Button variant="ghost" size="xs" onClick={() => reject()}>全部保留</Button><Button variant="primary" size="xs" onClick={() => accept()}>全部采纳</Button></div>}
      </div>}
      <div ref={scrollRef} className="tw-manuscript-scroll" onScroll={() => setSelection(null)}>
        <TabPanel id="read">{manuscriptArticle('read')}{navigation}</TabPanel>
        <TabPanel id="edit">
          <div className="tw-manuscript-edit-fields">
            <Input aria-label="章节标题" value={activeDraft.title} onChange={value => changeDraft('title', value)} fieldClassName="tw-manuscript-title-field" inputClassName="font-story text-title-1-medium" />
            <TextAreaField label="章节正文" value={activeDraft.body} onChange={value => changeDraft('body', value)} inputRef={bodyRef} rows={15} className="tw-manuscript-editor-field" inputClassName="tw-manuscript-editor-input text-manuscript" onSelect={event => {
              const input = event.currentTarget;
              const raw = input.value.slice(input.selectionStart, input.selectionEnd);
              const selected = raw.trim();
              const start = input.selectionStart + raw.length - raw.trimStart().length;
              if (!selected || !panelRef.current) { setSelection(null); return; }
              const rect = panelRef.current.getBoundingClientRect();
              const field = input.getBoundingClientRect();
              setSelection({ text: selected, start, x: rect.width / 2, y: Math.max(72, Math.min(rect.height - 112, field.top - rect.top + 24)) });
            }} />
          </div>{navigation}
        </TabPanel>
        <TabPanel id="review">{manuscriptArticle(project.compare)}
          <div className="tw-manuscript-suggestions">
            {!chapterSuggestions.length ? <EmptyState icon={<RiTextWrap className="size-7 text-tw-warm" />} title={allPending.length ? '本章没有待审修改' : '每一次修改，都由你决定'} description={allPending.length ? '其他章节还有修改建议，确认后才会写入稿件。' : '选中一段原文，告诉左侧助手你想怎么改。'}>
              {allPending.length > 0 ? <Button variant="secondary" size="small" onClick={() => changeChapter(allPending[0].chapterId)}>查看待审修改</Button> : <Button variant="secondary" size="small" leadingIcon={RiQuoteText} onClick={() => {
                const opening = chapter.body.split(/\n\s*\n/)[0];
                const quoted = opening.trim();
                if (quoted) onQuote(quoted, { chapterId: chapter.id, start: opening.length - opening.trimStart().length });
              }}>引用开篇，试试修改</Button>}
            </EmptyState> : chapterSuggestions.map((edit, index) => <Suggestion key={edit.id} edit={edit} number={index + 1} valid={canApplyPendingEdit(edit, chapter)} onAccept={() => accept([edit.id])} onReject={() => reject([edit.id])} />)}
          </div>{navigation}
        </TabPanel>
      </div>
    </Tabs>
    <footer className="tw-manuscript-footer"><span className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">{project.docMode === 'edit' ? <><RiEditLine className="size-4" />{hanCharacterCount(activeDraft.body).toLocaleString()} 汉字 · {hasUnsavedDraft ? '尚未保存' : '已保存'}</> : <><RiQuoteText className="size-4" />{project.docMode === 'review' ? '采纳前，原稿保持原样' : '选中文字，交给助手修改'}</>}</span>
      {project.docMode === 'edit' ? <Button variant="secondary" size="small" leadingIcon={RiSaveLine} onClick={() => { if (!hasUnsavedDraft && !canUndo) notify('稿件没有新的修改。'); else commitDraft(); }}>保存版本</Button> : <Button variant="ghost" size="small" leadingIcon={RiHistoryLine} onClick={openVersions}>{project.versions.length} 个版本</Button>}
    </footer>
    {selection && <div className="tw-manuscript-selection" style={{ left: selection.x, top: selection.y }} onPointerDown={event => event.preventDefault()}><span className="text-caption-1-regular text-text-secondary">已选 {characterCount(selection.text)} 字符</span><Button variant="primary" size="small" leadingIcon={RiQuoteText} onClick={sendQuote}>交给助手</Button></div>}

    <DialogShell title="这一章还有未保存的修改" description="保存后再继续，或保留当前稿件、舍弃这次草稿。" open={dialog === 'unsaved'} onClose={() => { setDialog(null); setDeferred(null); }} footer={<><Button variant="ghost" onClick={() => { setDialog(null); setDeferred(null); }}>继续编辑</Button><Button variant="secondary" onClick={discardAndContinue}>舍弃草稿</Button><Button variant="primary" leadingIcon={RiSaveLine} onClick={() => saveAndContinue()}>保存并继续</Button></>}>
      <p className="font-story text-title-3-medium">{activeDraft.title}</p><p className="mt-2 text-body-regular text-text-secondary">{hanCharacterCount(activeDraft.body).toLocaleString()} 汉字 · 草稿尚未写入项目数据。</p>
    </DialogShell>
    <DialogShell title="当前稿件已经更新" description="这份草稿基于更早的正文。保存草稿时，会先保留当前稿件的版本副本。" open={dialog === 'conflict'} onClose={() => { setDialog(null); setDeferred(null); }} footer={<><Button variant="ghost" onClick={() => { setDialog(null); setDeferred(null); }}>继续编辑</Button><Button variant="secondary" leadingIcon={RiDownload2Line} onClick={() => downloadText(`${project.title}-未保存草稿.md`, `# ${activeDraft.title}\n\n${activeDraft.body}`)}>导出草稿</Button><Button variant="primary" onClick={() => saveAndContinue(true)}>保存草稿为当前稿</Button></>}><p className="text-body-regular text-text-secondary">你可以导出草稿留存，或保存为当前稿。已有版本不会被删除。</p></DialogShell>
    {dialog === 'chapter-organization' && organizationPlan && <ChapterOrganizationDialog
      plan={organizationPlan} blocked={organizationBlocked} onConfirm={confirmChapterOrganization}
      onClose={() => {setDialog(null); setOrganizationPlan(null);}}/>}
    <DialogShell title="发起整稿质量修订" description="系统会保存完整原稿，先独立阅读全文、核对主要问题，再形成有限候选。候选不会自动覆盖当前稿件。" open={dialog === 'whole-request'} onClose={() => setDialog(null)} footer={<><Button variant="secondary" onClick={() => setDialog(null)}>取消</Button><Button variant="primary" leadingIcon={RiSparklingLine} disabled={!wholeInstruction.trim() || (useWritingGoal && !writingGoalText.trim())} onClick={() => { const instruction = wholeInstruction.trim(); if (!instruction || !onWholeRevision) return; try { const goals = useWritingGoal ? makeWritingGoalInput(writingGoalDimension, writingGoalText, writingGoalBoundary) : undefined; setDialog(null); onWholeRevision(instruction, goals, makeGoalImprovementPolicy(useWritingGoal && assessGoalIncrement)); } catch(error) { notify(error instanceof Error ? error.message : '写作目标无效。'); } }}>开始整稿修订</Button></>}>
      <div className="flex flex-col gap-4"><TextAreaField label="本轮整稿修改目标" value={wholeInstruction} onChange={setWholeInstruction} rows={6} maxLength={12000} autoFocus placeholder="例如：检查人物情绪变化与结尾代价，只修改有多处原文证据支持的问题；保留有效回环、留白和克制。" /><p className="text-caption-1-regular text-text-secondary">修改按独立修订组提供；关联组必须一起选择。系统会保留不用理由、未解决项和原稿版本。</p></div>
      <div className="mt-5 rounded-2xl border border-border-button-default p-4">
        <label className="flex cursor-pointer items-center gap-3 text-body-medium"><input type="checkbox" checked={useWritingGoal} onChange={event=>setUseWritingGoal(event.target.checked)} />按写作目标查找参考（可选）</label>
        {useWritingGoal && <div className="mt-4 flex flex-col gap-4">
          <Select aria-label="想加强的方面" selectedKey={writingGoalDimension} onSelectionChange={value=>setWritingGoalDimension(String(value) as WritingGoalDimension)} triggerClassName="w-full">
            {(Object.keys(writingGoalLabels) as WritingGoalDimension[]).map(value=><SelectItem key={value} id={value} textValue={writingGoalLabels[value]}>{writingGoalLabels[value]}</SelectItem>)}
          </Select>
          <TextAreaField label="具体想加强什么" value={writingGoalText} onChange={setWritingGoalText} rows={3} maxLength={2000} placeholder="例如：让妹妹的无偿付出被真正看见，但保留她不愿和解的选择。" />
          <TextAreaField label="需要保留的内容（选填）" value={writingGoalBoundary} onChange={setWritingGoalBoundary} rows={2} maxLength={1000} placeholder="例如：仍按期关店，不改变原稿结尾。" />
          <label className="flex cursor-pointer items-center gap-3 text-body-2-medium"><input type="checkbox" checked={assessGoalIncrement} onChange={event=>setAssessGoalIncrement(event.target.checked)} />评估目标的进一步改善空间（可选）</label>
          {assessGoalIncrement && <p className="text-caption-1-regular text-text-secondary">先记录原稿已经做到什么，再评估有限的改善机会。没有适合的机会时可以保留原稿。</p>}
          <p className="text-caption-1-regular text-text-secondary">系统会先查找相关写法，再判断是否适合这篇稿件；结果中会记录实际采用或不用的原因。</p>
        </div>}
      </div>
    </DialogShell>
    <DialogShell title="整稿候选与原稿" description="先看主要问题和候选结果；证据、材料与未解决细节默认收起。文学判断仍需你审阅。" open={dialog === 'whole-candidate'} onClose={() => setDialog(null)} className="tw-manuscript-version-dialog" footer={qualityReady ? <><Button variant="secondary" onClick={keepWholeOriginal}>保留原稿</Button><Button variant="primary" leadingIcon={RiCheckLine} disabled={!qualityAdoptable} onClick={adoptQualityGroups}>采纳所选修订组</Button></> : wholeReady ? <><Button variant="secondary" onClick={keepWholeOriginal}>保留原稿</Button><Button variant="primary" leadingIcon={RiCheckLine} disabled={!wholeAdoptable} onClick={adoptWholeRevision}>整体采纳候选</Button></> : <Button onClick={() => setDialog(null)}>关闭</Button>}>
      {wholeResult && project.runtime ? wholeMode === 'whole-manuscript-v2' ? <><CandidateRecheckPanel project={project} onSelect={adoptCheckedCandidate} sourceChanged={candidateSourceChanged} /><WholeQualityDetails result={wholeResult} source={project.runtime.baseManuscript.chapters} disposition={project.runtime.resultDisposition} conflicted={project.runtime.resultDisposition === 'held' || candidateSourceChanged} groups={qualityGroups} selectedGroupIds={qualitySelectedGroupIds} onToggleGroup={toggleQualityGroup} /></> : <WholeRevisionDetails result={wholeResult} source={project.runtime.baseManuscript.chapters} disposition={project.runtime.resultDisposition} conflicted={project.runtime.resultDisposition === 'held' || candidateSourceChanged} /> : <p className="text-body-regular text-text-secondary">当前没有可查看的整稿候选。</p>}
    </DialogShell>
    <DialogShell title="修改作品书名" open={dialog === 'project-title'} onClose={() => { setTitlePlan(null); setDialog(null); }}>
      {titlePlan && <ProjectTitlePreview plan={titlePlan} blocked={titleEditBlocked || !canApplyProjectTitle(project, titlePlan)}
        onConfirm={confirmProjectTitle} onCancel={() => { setTitlePlan(null); setDialog(null); }} />}
    </DialogShell>
    <DialogShell title="把故事带走" description="只导出当前已保存、已采纳的稿件，待审建议不会写入文件。" open={dialog === 'export'} onClose={() => setDialog(null)}>
      <div className="mb-6 flex items-center gap-4 rounded-3xl border border-border-button-default bg-tw-glass p-4"><RiFileTextLine className="size-8 text-tw-warm" /><div><p className="text-headline-medium">{project.title}</p><p className="text-body-2-regular text-text-secondary">{project.chapters.length} 章 · {hanCharacterCount(project.chapters.map(item => item.body).join('')).toLocaleString()} 汉字</p></div></div>
      <div className="grid grid-cols-2 gap-4">{(['txt', 'md'] as const).map(format => <Button key={format} variant="secondary" leadingIcon={RiDownload2Line} onClick={() => { downloadText(`${project.title}.${format}`, exportManuscript(project, format)); setDialog(null); notify('稿件已导出。'); }}>{format === 'txt' ? '纯文本 TXT' : 'Markdown'}</Button>)}</div>
    </DialogShell>
    <DialogShell title={versionExportPreview ? '导出所选存稿' : checkpointPreview ? '保存命名存稿' : forkPreview ? '从存稿新建作品' : wholePreview ? '恢复整稿' : preview ? '恢复一个章节' : dialog === 'report-version' ? '查看对应存稿' : '每一次落笔，都有迹可循。'} description={preview || wholePreview || forkPreview || checkpointPreview || versionExportPreview ? undefined : dialog === 'report-version' ? '只读查看存稿及其评阅报告。' : '恢复历史版本时，当前稿件也会保留一份副本。'} open={versionDialogOpen} onClose={() => { setRestorePlan(null); setWholeRestorePlan(null); setForkPlan(null); setCheckpointPlan(null); setVersionExportPlan(null); setDialog(null); }} className="tw-manuscript-version-dialog" footer={preview || wholePreview || forkPreview || checkpointPreview || versionExportPreview ? undefined : dialog === 'report-version' ? <>{selectedVersion && <Button variant="secondary" leadingIcon={RiDownload2Line} onClick={previewVersionExport}>导出所选存稿</Button>}<Button onClick={() => setDialog(null)}>返回当前稿</Button></> : selectedVersion ? <><Button variant="ghost" leadingIcon={RiDownload2Line} onClick={previewVersionExport}>导出所选存稿</Button><Button variant="secondary" onClick={previewVersionFork}>以此存稿新建作品</Button><Button variant="primary" leadingIcon={RiHistoryLine} disabled={JSON.stringify(selectedVersion.chapters) === JSON.stringify(project.chapters) && (!selectedVersion.title || selectedVersion.title === project.title)} onClick={previewVersionRestore}>{versionCompare ? `恢复列表所选存稿「${selectedVersion.label}」` : '恢复此版本'}</Button></> : undefined}>
      {dialog === 'versions' && !preview && !wholePreview && !forkPreview && !checkpointPreview && !versionExportPreview &&
        <div className="mb-4 flex"><Button variant="secondary" leadingIcon={RiSaveLine} onClick={previewCheckpoint}>保存当前稿件为新存稿</Button></div>}
      {versionExportPreview ? <VersionExportPreview key={versionExportPreview.version.id} plan={versionExportPreview}
        blocked={selectedVersion?.id !== versionExportPreview.version.id || !canExportVersion(project, versionExportPreview)}
        onDownload={downloadSavedVersion} onCancel={() => setVersionExportPlan(null)} />
        : checkpointPreview ? <VersionCheckpointPreview plan={checkpointPreview} pendingCount={allPending.length}
        blocked={!canApplyCheckpoint(project, checkpointPreview) || [...sessionDrafts.values()].some(draft => draft.projectId === project.id)}
        onConfirm={confirmCheckpoint} onCancel={() => setCheckpointPlan(null)} />
        : forkPreview ? <VersionForkPreview plan={forkPreview}
        blocked={!canApplyVersionFork(project, forkPreview) || state.projects.some(item => item.id === forkPreview.newProjectId)}
        onConfirm={confirmVersionFork} onCancel={() => setForkPlan(null)} />
        : wholePreview ? <VersionRestorePreview plan={wholePreview}
        blocked={!canApplyVersionRestore(project, wholePreview) || [...sessionDrafts.values()].some(draft => draft.projectId === project.id)}
        onConfirm={confirmVersionRestore} onCancel={() => setWholeRestorePlan(null)} />
        : preview ? <ChapterRestorePreview plan={preview} blocked={restoreBlocked}
        pendingCount={allPending.filter(edit => edit.chapterId === preview.current.id).length}
        onCancel={() => setRestorePlan(null)} onConfirm={confirmChapterRestore} />
        : selectedVersion ? <div className="tw-manuscript-version-layout"><VersionList versions={project.versions} selectedId={selectedVersion.id} onSelect={setVersionId} />
        <div className="tw-manuscript-version-preview"><div className="tw-manuscript-version-preview-header"><h3 className="min-w-0 break-words text-headline-medium">{selectedVersion.label}</h3><Button variant="secondary" size="small" aria-pressed={versionCompare} onClick={() => { setVersionId(selectedVersion.id); setVersionCompare(value => !value); }}>{versionCompare ? '查看全文' : '对比版本'}</Button></div><div key={`${selectedVersion.id}:${versionCompare}`} className="tw-manuscript-version-body">
          {dialog === 'versions' && <VersionLabelEditor key={`label:${selectedVersion.id}`} version={selectedVersion} onRename={renameSavedVersion} />}
          {versionDialogOpen && <SavedVersionReports key={`reports:${selectedVersion.id}`} project={project} version={selectedVersion} history={history} hasUnsavedDraft={hasUnsavedDraft}
            reportId={dialog === 'report-version' && reportTarget?.versionId === selectedVersion.id ? reportTarget.reportId : undefined}/>}
          {versionCompare ? <SavedVersionComparison key={`comparison:${selectedVersion.id}`} source={selectedVersion} project={project}
            onRestoreChapter={dialog === 'versions' ? previewChapterRestore : undefined} /> : <SavedManuscriptPreview key={selectedVersion.id} version={selectedVersion} />}</div></div>
      </div> : dialog === 'report-version' ? <p role="status">对应存稿已移除。</p> : <EmptyState icon={<RiHistoryLine className="size-8 text-tw-warm" />} title="这里会留下故事的变化" description="保存一次版本，就可以从这里回到它。"></EmptyState>}
    </DialogShell>
  </section>;
}

const objectValue = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const arrayValue = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const textValue = (value: unknown): string => typeof value === 'string' ? value : '';
const textList = (value: unknown): string[] => arrayValue(value).filter((item): item is string => typeof item === 'string');

export function WritingGoalDetails({ value }: { value: unknown }) {
  const report=objectValue(value);
  if(report?.schemaVersion!=='whole-quality-writing-goals-report-1')return null;
  const goals=arrayValue(report.goals).map(objectValue).filter((row): row is Record<string,unknown>=>Boolean(row));
  if(!goals.length)return null;
  const outcomes: Record<string,string>={query_unavailable:'参考查询暂不可用',no_hits:'已查询，未找到匹配参考',
    hits_not_supplied_budget:'找到参考，本次未进入审查',supplied_all_declined:'命中后未采用',use_not_proven:'采用尚未证实',used_exact_text_located:'已记录采用及正文位置'};
  const count=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0?String(value):'未核实';
  return <details className="rounded-2xl border border-border-button-default p-4" aria-label="写作目标与参考使用">
    <summary className="cursor-pointer text-body-medium">写作目标与参考使用 · {goals.length} 项</summary>
    <p className="mt-2 text-caption-1-regular text-text-secondary">这些是你希望加强的方向，和原稿已确认的问题分别记录。采用记录不代表写作质量已经通过。</p>
    <div className="mt-3 flex flex-col gap-3">{goals.map((row,index)=>{
      const goal=objectValue(row.goal)??{},problem=objectValue(goal.problem)??{},query=objectValue(row.deepQuery)??{},disposition=objectValue(row.disposition)??{};
      const materials=arrayValue(row.materials).map(objectValue).filter((item):item is Record<string,unknown>=>Boolean(item));
      return <section key={textValue(goal.id)||index} className="rounded-xl border border-border-button-default p-3">
        <p className="text-body-medium">{writingGoalLabels[textValue(goal.dimension) as WritingGoalDimension]||`写作目标 ${index+1}`} · {outcomes[textValue(row.deepMaterialOutcome)]||'采用状态待核实'}</p>
        <p className="mt-2 whitespace-pre-wrap text-body-regular">{textValue(problem.statement)}</p>
        <p className="mt-2 text-caption-1-regular text-text-secondary">查询命中 {count(query.returnedCandidateCount)} 份 · 本次进入审查 {count(query.suppliedMaterialCount)} 份</p>
        <p className="mt-1 text-body-2-regular text-text-secondary">{disposition.decision==='attempt'?'方案：尝试修订':disposition.decision==='preserve'?'方案：保留原稿':'方案：尚未确认'}{textValue(disposition.reason)?`。${textValue(disposition.reason)}`:''}</p>
        {objectValue(disposition.incrementalAssessment) && <GoalIncrementDetails value={disposition.incrementalAssessment} />}
        {materials.length>0&&<details className="mt-3"><summary className="cursor-pointer text-body-2-medium">查看采用或不用的原因</summary>{materials.map((item,i)=><div key={textValue(item.supplyId)||i} className="mt-3">
          <p className="text-body-2-regular">{item.status==='used_exact_text_located'?'已记录正文落点':item.status==='unused'?'未采用':'采用未证实'}：{textValue(item.reason)||'尚未提供理由。'}</p>
          {textValue(item.caveat)&&<p className="mt-1 text-caption-1-regular text-text-secondary">适用边界：{textValue(item.caveat)}</p>}
          {arrayValue(item.manuscriptEvidence).length>0&&<EvidenceList value={item.manuscriptEvidence}/>}
        </div>)}</details>}
      </section>;
    })}</div>
  </details>;
}

export function GoalIncrementDetails({ value }: { value: unknown }) {
  const row=objectValue(value); if(!row)return null;
  const labels:Record<string,string>={present:'已有体现',partial:'部分体现',not_established:'尚未确立'};
  const opportunity=objectValue(row.opportunity);
  return <details className="mt-3"><summary className="cursor-pointer text-body-2-medium">目标改善空间</summary>
    <p className="mt-2 text-body-2-regular">原稿：{labels[textValue(row.currentAchievement)]||'待核实'}。{textValue(row.currentAchievementReason)}</p>
    <EvidenceList value={row.currentAchievementEvidence}/>
    <p className="mt-2 text-body-2-regular">{row.opportunityAssessment==='attempt'?'尝试有限修订':row.opportunityAssessment==='preserve'?'保留原稿':'尚未形成决定'}：{textValue(row.opportunityReason)}</p>
    {opportunity && <><p className="mt-2 text-body-2-regular">预期变化：{textValue(opportunity.expectedIncrement)}</p><EvidenceList value={opportunity.sourceEvidence}/></>}
    <p className="mt-2 text-caption-1-regular text-text-secondary">这是修改方案的判断，是否改善仍需审阅；没有修订也是有效结果。</p>
  </details>;
}

export function DeepReferenceDetails({ value }: { value: unknown }) {
  const bundle = objectValue(value);
  if (!bundle) return null;
  const candidates = arrayValue(bundle.candidates).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const used = candidates.filter(item => item.status === 'used_exact_text_located').length;
  const noWholeQuery = bundle.path === 'whole_manuscript_quality' && Array.isArray(bundle.dataQueries) && bundle.dataQueries.length === 0;
  const availability = noWholeQuery ? '本轮未发起深层参考查询'
    : ({ matched: '已查询到深层参考', uncovered: '已查询，当前问题无可用命中', unavailable: '深层参考暂不可用', not_connected: '深层参考未接通' } as Record<string, string>)[textValue(bundle.callbackStatus)] || '查询状态未验证';
  return <details className="mx-5 mb-3 rounded-2xl border border-border-button-default bg-tw-glass p-4" aria-label="深层分析材料采用详情">
    <summary className="cursor-pointer text-body-medium">深层分析 · {availability} · 正文逐字落点 {used}/{candidates.length}</summary>
    <p className="mt-2 text-caption-1-regular text-text-secondary">材料召回、方案决定与正文逐字落点分别记录；逐字落点不证明文学改善。</p>
    <div className="mt-3 flex flex-col gap-3">{candidates.map((item, index) => {
      const evidence = arrayValue(item.manuscriptEvidence).map(objectValue).filter((entry): entry is Record<string, unknown> => Boolean(entry));
      return <section key={textValue(item.materialId) || index} className="rounded-xl border border-border-button-default p-3">
        <p className="text-body-2-medium">{textValue(item.materialId) || `材料 ${index + 1}`} · {item.status === 'used_exact_text_located' ? '正文有逐字落点' : item.status === 'unused' ? '未采用' : '采用未证实'}</p>
        <p className="mt-1 break-all text-caption-1-regular text-text-tertiary">来源 SHA {textValue(item.sourceMaterialSha256) || textValue(item.contentSha256) || '未提供'} · 决定 {textValue(item.decision) || '未提供'}</p>
        {textValue(item.functionalChoice) && <p className="mt-2 text-body-2-regular text-text-secondary">写作功能：{textValue(item.functionalChoice)}</p>}
        {textValue(item.psychologicalChange) && <p className="mt-1 text-body-2-regular text-text-secondary">心理变化：{textValue(item.psychologicalChange)}</p>}
        {textValue(item.characterChoice) && <p className="mt-1 text-body-2-regular text-text-secondary">人物选择：{textValue(item.characterChoice)}</p>}
        {textValue(item.consequence) && <p className="mt-1 text-body-2-regular text-text-secondary">后果：{textValue(item.consequence)}</p>}
        {textValue(item.notProvenReason) && <p className="mt-2 text-body-2-regular text-text-tertiary">未证实：{textValue(item.notProvenReason)}</p>}
        {evidence.length > 0 && <details className="mt-2"><summary className="cursor-pointer text-body-2-medium">实际正文位置 · {evidence.length}</summary><div className="mt-2"><EvidenceList value={evidence.flatMap(entry => arrayValue(entry.evidence).length ? arrayValue(entry.evidence) : [entry])} /></div></details>}
        {textValue(item.caveat) && <p className="mt-2 text-caption-1-regular text-text-tertiary">适用边界：{textValue(item.caveat)}</p>}
        {textList(item.limitations).map((line, lineIndex) => <p key={lineIndex} className="mt-1 text-caption-1-regular text-text-tertiary">局限：{line}</p>)}
      </section>;
    })}{!candidates.length && <p className="text-body-2-regular text-text-secondary">没有可展示的深层参考候选；不可视为没有相关材料。</p>}</div>
    {textList(bundle.limitations).map((line, index) => <p key={index} className="mt-2 text-caption-1-regular text-text-tertiary">{line}</p>)}
  </details>;
}

function EvidenceList({ value }: { value: unknown }) {
  const rows = arrayValue(value).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  if (!rows.length) return <p className="text-body-2-regular text-text-tertiary">未列出可定位证据。</p>;
  return <div className="flex flex-col gap-2">{rows.map((row, index) => <blockquote key={`${textValue(row.chapterId)}-${index}`} className="rounded-xl border border-border-button-default p-3"><p className="text-caption-1-medium text-text-tertiary">{textValue(row.chapterId) || '未标明章节'}{Number.isSafeInteger(row.start) ? ` · UTF-16 位置 ${row.start}` : ''}{textValue(row.purpose) ? ` · ${textValue(row.purpose)}` : ''}{textValue(row.textRole) ? ` · ${textValue(row.textRole)}` : ''}</p><p className="mt-2 whitespace-pre-wrap font-story text-body-regular">{textValue(row.quote) || '未提供引文'}</p>{textList(row.sourceEvidenceIds).length > 0 && <p className="mt-2 break-all text-caption-1-regular text-text-tertiary">来源证据 {textList(row.sourceEvidenceIds).join('、')}</p>}{textValue(row.explanation) && <p className="mt-1 text-caption-1-regular text-text-secondary">{textValue(row.explanation)}</p>}</blockquote>)}</div>;
}

const displayItemText = (value: unknown, fallback: string): string => {
  const item = objectValue(value);
  return item ? textValue(item.observation) || textValue(item.issue) || textValue(item.summary) || textValue(item.reason) || textValue(item.action) || fallback : textValue(value) || fallback;
};

function CrossChapterReviewDetails({ quality, source, candidate }: { quality: Record<string, unknown>; source: Chapter[]; candidate: Chapter[] }) {
  const bundle = objectValue(quality.crossChapterReview);
  const review = objectValue(bundle?.review);
  const recheckBundle = objectValue(quality.crossChapterRecheck);
  const recheckReview = objectValue(recheckBundle?.review);
  const recheckIncomplete = objectValue(quality.crossChapterRecheckIncomplete);
  const resolution = objectValue(quality.crossChapterResolution);
  if (bundle?.schemaVersion !== 'whole-quality-cross-chapter-bundle-1' || review?.schemaVersion !== 'cross-chapter-review-result-1') return null;
  const summary = crossChapterSummary(quality);
  if (!summary) return null;
  const findings = arrayValue(review.findings).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const recheckFindings = arrayValue(recheckReview?.findings).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const outcomeItems = arrayValue(resolution?.items).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const outcomeByFinding = new Map(outcomeItems.map(item => [textValue(item.findingId), item]));
  const statusLabel = (status: unknown) => status === 'confirmed_conflict' ? '已确认冲突' : status === 'ambiguous' ? '待澄清' : status === 'resolved' ? '已确认非冲突' : '状态未知';
  const repairLabel = (status: unknown) => status === 'resolved_in_candidate' ? '候选已修复' : status === 'unresolved' ? '未确认修复' : '';
  const rereadLabel = (status: unknown) => ({ resolved: '复查确认已解决', unresolved: '复查确认未解决', uncertain: '复查仍不确定', not_attempted: '未执行复查', incomplete: '复查未完成' } as Record<string, string>)[textValue(status)] || '未记录候选复查';

  return <details className="rounded-2xl border border-border-button-default p-4">
    <summary className="cursor-pointer text-body-medium">{summary.label}</summary>
    <div className="mt-4 flex flex-col gap-4">
      <p className="text-body-regular text-text-secondary">原稿待澄清 {summary.sourceAmbiguous} 项，已确认非冲突 {summary.sourceResolved} 项，原定问题未结案 {summary.unrepairedOriginalIssues} 项。任务流程完成只表示报告已保存，不代表质量通过；未改动不算修复。</p>
      {recheckIncomplete?.status === 'incomplete' && <p className="text-body-regular text-text-error-primary">候选跨章核查未完成，两次失败记录已保留。正文修改可继续接受独立盲评，但不能把缺少核查结果当作没有矛盾，当前候选不可采纳。</p>}
      {findings.length ? findings.map((finding, index) => {
        const findingId = textValue(finding.id) || textValue(finding.groupId) || `finding-${index + 1}`;
        const outcome = outcomeByFinding.get(findingId);
        const counterchecks = Object.entries(objectValue(finding.counterchecks) ?? {}).map(([name, value]) => ({ name, value: objectValue(value) })).filter(item => item.value);
        return <section key={`${textValue(finding.groupId)}-${index}`} className="rounded-xl bg-tw-glass p-4">
          <div className="flex flex-wrap items-center gap-2"><p className="text-body-medium">{textValue(finding.summary) || `跨章发现 ${index + 1}`}</p><span className="rounded-full border border-border-button-default px-2 py-1 text-caption-1-medium">{statusLabel(finding.status)}</span>{outcome && <span className="rounded-full border border-border-button-default px-2 py-1 text-caption-1-medium">{repairLabel(outcome.repairStatus)}</span>}</div>
          <p className="mt-2 text-caption-1-regular text-text-tertiary">{textValue(finding.resolutionReason) || '未记录原稿裁定原因'}{textValue(finding.sameEventDecision) ? ` · 同一事件判断：${textValue(finding.sameEventDecision)}` : ''}</p>
          {crossChapterBoundaryNote(finding) && <p className="mt-2 text-body-2-regular text-text-secondary">{crossChapterBoundaryNote(finding)}</p>}
          <details className="mt-3 rounded-xl border border-border-button-default p-3"><summary className="cursor-pointer text-body-2-medium">原稿逐字证据（{arrayValue(finding.evidence).length}）</summary><div className="mt-3"><EvidenceList value={finding.evidence} /></div></details>
          {outcome && <details className="mt-3 rounded-xl border border-border-button-default p-3"><summary className="cursor-pointer text-body-2-medium">候选复查结果：{rereadLabel(outcome.rereadAssessment)}</summary><p className="mt-2 text-body-regular text-text-secondary">{textValue(outcome.reason) || '未记录复查理由'}</p>{textList(outcome.planItemIds).length > 0 && <p className="mt-2 text-caption-1-regular text-text-tertiary">关联修订组：{textList(outcome.planItemIds).join('、')}</p>}</details>}
          {counterchecks.length > 0 && <details className="mt-3 rounded-xl border border-border-button-default p-3"><summary className="cursor-pointer text-body-2-medium">反证与澄清检查（{counterchecks.length}）</summary><div className="mt-3 flex flex-col gap-3">{counterchecks.map(({ name, value }) => <div key={name}><p className="text-body-2-medium">{countercheckName(name)} · {countercheckAssessment(value?.assessment)}</p><p className="mt-1 text-body-2-regular text-text-secondary">{textValue(value?.rationale) || '未记录理由'}</p>{arrayValue(value?.evidence).length > 0 && <div className="mt-2"><EvidenceList value={value?.evidence} /></div>}</div>)}</div></details>}
        </section>;
      }) : <p className="text-body-regular text-text-secondary">跨章核查没有形成候选比较项。</p>}
      {recheckBundle?.schemaVersion === 'whole-quality-cross-chapter-bundle-1' && <details className="rounded-xl border border-border-button-default p-3"><summary className="cursor-pointer text-body-2-medium">候选版本独立复查（{recheckFindings.length}）</summary><div className="mt-3 flex flex-col gap-3">{recheckFindings.length ? recheckFindings.map((finding, index) => <section key={`${textValue(finding.groupId)}-${index}`} className="rounded-xl bg-tw-glass p-3"><p className="text-body-medium">{textValue(finding.summary) || `候选复查 ${index + 1}`}</p><p className="mt-1 text-caption-1-regular text-text-tertiary">{statusLabel(finding.status)} · {textValue(finding.resolutionReason) || '未记录裁定原因'}</p>{crossChapterBoundaryNote(finding) && <p className="mt-2 text-body-2-regular text-text-secondary">{crossChapterBoundaryNote(finding)}</p>}<div className="mt-3"><EvidenceList value={finding.evidence} /></div></section>) : <p className="text-body-regular text-text-secondary">候选复查没有形成比较项。</p>}</div></details>}
      <details className="rounded-xl border border-border-button-default p-3"><summary className="cursor-pointer text-body-2-medium">原稿与候选版本</summary><div className="mt-4"><VersionComparison previous={{ id: 'cross-chapter-source', label: '跨章核查原稿', date: '', chapters: source }} current={candidate} beforeLabel="原稿" afterLabel="候选版本" /></div></details>
    </div>
  </details>;
}

function WholeQualityDetails({ result, source, disposition, conflicted, groups, selectedGroupIds, onToggleGroup }: {
  result: RuntimeResult;
  source: Chapter[];
  disposition: RuntimeBinding['resultDisposition'];
  conflicted: boolean;
  groups: ReturnType<typeof wholeQualityAdoptionGroups>;
  selectedGroupIds: string[];
  onToggleGroup: (groupId: string) => void;
}) {
  const whole = result.wholeRevision ?? {};
  const quality = objectValue(whole.quality) ?? {};
  const reading = objectValue(quality.independentReading) ?? {};
  const plan = objectValue(whole.plan) ?? {};
  const diff = objectValue(whole.diff) ?? {};
  const adoption = objectValue(whole.adoption) ?? {};
  const materialUseRecord = objectValue(quality.materialUse);
  const materialLedgers = arrayValue(materialUseRecord?.ledgers).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const materialUse: Record<string, unknown>[] = materialLedgers.flatMap(ledger => arrayValue(ledger.decisions).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item)).map(item => ({ ...item, issueId: textValue(ledger.issueId) })));
  const priorityRows = arrayValue(quality.issuePriorities).length ? arrayValue(quality.issuePriorities) : arrayValue(reading.majorIssues).length ? arrayValue(reading.majorIssues) : arrayValue(reading.issues).length ? arrayValue(reading.issues) : arrayValue(reading.findings);
  const priorities = priorityRows.filter(item => { const row = objectValue(item); return row?.priority === 'major' && row?.disposition === 'investigate'; });
  const unresolved = arrayValue(whole.unresolvedItems).length ? arrayValue(whole.unresolvedItems) : arrayValue(quality.unresolved).length ? arrayValue(quality.unresolved) : arrayValue(whole.unresolved);
  const sceneChanges = arrayValue(quality.sceneChanges);
  const feasibilityRecord = objectValue(quality.feasibility);
  const feasibility = arrayValue(quality.feasibility).length ? arrayValue(quality.feasibility) : arrayValue(feasibilityRecord?.checks).length ? arrayValue(feasibilityRecord?.checks) : arrayValue(feasibilityRecord?.groups).length ? arrayValue(feasibilityRecord?.groups) : arrayValue(feasibilityRecord?.items);
  const planItems = arrayValue(plan.items).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const changedIds = textList(diff.changedChapterIds);
  const sourceChapters = arrayValue(whole.sourceChapters).length
    ? arrayValue(whole.sourceChapters).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item)).map(item => ({ id: textValue(item.id), title: textValue(item.title), body: textValue(item.body) })).filter(item => item.id && item.title && item.body)
    : source;
  const selection = new Set(selectedGroupIds);
  const adoptionRecord = objectValue(adoption) ?? {};
  const requiredBaseRevision = textValue(adoptionRecord.requiredBaseRevision);
  const statusLabel = ({ candidate_ready: '候选已生成，质量未验收', candidate_ready_reread_incomplete: '候选已生成，最终复读未完整闭合', candidate_ready_cross_check_incomplete: '候选已生成，跨章核查未完成，可独立盲评但不可采纳', no_change: '未改动不算修复' } as Record<string, string>)[textValue(whole.status)] || '状态记录不完整';
  const qualityAdoption = disposition === 'partially-applied' ? '混合稿没有继承完整候选的复读结论，仍需复核所选组合。' : disposition === 'applied' ? '全部修订组已采纳，采纳前原稿已保存。' : '选择修订组不会立即修改正文；点击采纳后才会生成新版本。';

  return <div className="flex flex-col gap-5">
    <section className="rounded-2xl border border-border-button-default p-4">
      <p className="text-body-medium">候选状态：{statusLabel}</p>
      <p className="mt-2 text-body-regular text-text-secondary">主要问题 {priorities.length} 项 · 修订组 {groups.length} 个 · 变化章节 {changedIds.length || '0'} 个。</p>
      <p className="mt-2 text-body-regular text-text-secondary">任务完成只表示结果已保存，不代表文学质量通过。</p>
      <p className="mt-2 text-body-regular text-text-secondary">{qualityAdoption}</p>
      {conflicted && <p className="mt-2 text-body-regular text-text-error-primary">当前工作稿与任务起点不一致，修订组不可采纳。</p>}
      {textValue(result.warnings?.[0]) && <p className="mt-2 text-body-regular text-text-error-primary">{result.warnings[0]}</p>}
      <p className="mt-2 text-caption-1-regular text-text-tertiary">采纳状态：{wholeRevisionDispositionLabel(disposition)}{requiredBaseRevision ? ` · 基准版本 ${requiredBaseRevision.slice(0, 12)}…` : ''}</p>
    </section>

    <WritingGoalDetails value={quality.writingGoals}/>
    <RevisionEvidenceDetails value={quality.revisionEvidence}/>

    <section>
      <h3 className="mb-3 text-headline-medium">独立修订组</h3>
      <div className="flex flex-col gap-3">{groups.length ? groups.map((group, index) => {
        const selected = selection.has(group.id);
        const linked = group.linkedGroupIds.length ? linkedWholeQualityGroupIds(result, group.id).filter(id => id !== group.id) : [];
        const planItem = planItems.find(item => group.planItemIds.includes(textValue(item.id)));
        const risks = textList(planItem?.risks);
        return <section key={group.id} className="rounded-2xl border border-border-button-default p-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><p className="text-body-medium">{group.label || `修订组 ${index + 1}`}</p><p className="mt-1 text-caption-1-regular text-text-tertiary">{group.chapterIds.length ? `涉及章节：${group.chapterIds.join('、')}` : `方案：${group.planItemIds.join('、')}`}</p></div><Button variant={selected ? 'primary' : 'secondary'} size="small" disabled={!group.eligible || conflicted || disposition !== 'whole-quality-groups'} onClick={() => onToggleGroup(group.id)}>{selected ? '已选择' : group.eligible ? '选择此组' : '不可采纳'}</Button></div>
          {group.reasons.map((reason, reasonIndex) => <p key={reasonIndex} className="mt-2 text-body-regular text-text-secondary">{reason}</p>)}
          {risks[0] && <p className="mt-2 text-body-2-regular text-text-secondary">主要风险：{risks[0]}</p>}
          {linked.length > 0 && <p className="mt-2 text-body-2-regular text-text-secondary">关联组 {linked.join('、')} 将一起选择或取消。</p>}
          {!group.eligible && <p className="mt-2 text-body-2-regular text-text-error-primary">该组未通过可采纳条件，保留原文。</p>}
          {group.unusedReasons.length > 0 && <details className="mt-3 rounded-xl bg-tw-glass p-3"><summary className="cursor-pointer text-body-2-medium">不采用理由</summary>{group.unusedReasons.map((reason, reasonIndex) => <p key={reasonIndex} className="mt-2 text-body-2-regular text-text-secondary">{reason}</p>)}</details>}
          {planItem && <details className="mt-3 rounded-xl bg-tw-glass p-3"><summary className="cursor-pointer text-body-2-medium">方案、风险与保护范围</summary>{textValue(planItem.action) && <p className="mt-2 text-body-regular text-text-secondary">方案：{textValue(planItem.action)}</p>}{textValue(planItem.expectedEffect) && <p className="mt-2 text-body-regular text-text-secondary">预期作用：{textValue(planItem.expectedEffect)}</p>}{risks.map((risk, riskIndex) => <p key={riskIndex} className="mt-2 text-body-2-regular text-text-secondary">风险：{risk}</p>)}</details>}
        </section>;
      }) : <p className="text-body-regular text-text-secondary">没有形成可独立采纳的修订组，原稿保持不变。</p>}</div>
    </section>

    <details className="rounded-2xl border border-border-button-default p-4"><summary className="cursor-pointer text-body-medium">原稿与完整候选对比（{changedIds.length} 章）</summary><div className="mt-4"><VersionComparison previous={{ id: 'whole-quality-source', label: '任务起点原稿', date: '', chapters: sourceChapters }} current={result.chapters} beforeLabel="原稿" afterLabel="完整候选" /></div></details>

    <CrossChapterReviewDetails quality={quality} source={sourceChapters} candidate={result.chapters} />
    {objectValue(quality.deepReference) && <DeepReferenceDetails value={quality.deepReference} />}

    <details className="rounded-2xl border border-border-button-default p-4"><summary className="cursor-pointer text-body-medium">主要问题与独立阅读（{priorities.length}）</summary><div className="mt-4 flex flex-col gap-3">{priorities.length ? priorities.map((item, index) => { const row = objectValue(item); return <section key={textValue(row?.id) || index} className="rounded-xl bg-tw-glass p-4"><p className="text-body-medium">{displayItemText(item, `问题 ${index + 1}`)}</p>{row && textValue(row.expectedEffect) && <p className="mt-2 text-body-regular text-text-secondary">预期作用：{textValue(row.expectedEffect)}</p>}{row && <div className="mt-3"><EvidenceList value={row.evidence} /></div>}{row && textList(row.limitations).map((line, lineIndex) => <p key={lineIndex} className="mt-2 text-body-2-regular text-text-tertiary">边界：{line}</p>)}</section>; }) : <p className="text-body-regular text-text-secondary">独立阅读没有列出需要修改的主要问题。</p>}{sceneChanges.length > 0 && <p className="text-body-2-regular text-text-secondary">全文阅读记录了 {sceneChanges.length} 条场景变化；详细记录由任务结果保留。</p>}</div></details>

    <details className="rounded-2xl border border-border-button-default p-4"><summary className="cursor-pointer text-body-medium">材料采用与可行性（{materialUse.length + feasibility.length}）</summary><div className="mt-4 flex flex-col gap-3">{materialUse.map((item, index) => <section key={`${textValue(item.issueId)}-${textValue(item.materialId) || index}`} className="rounded-xl bg-tw-glass p-3"><p className="text-body-medium">材料 {textValue(item.materialId) || index + 1} · {textValue(item.decision) === 'used' || textValue(item.decision) === 'adopt' ? '采用' : '不采用'}</p>{textValue(item.issueId) && <p className="mt-1 text-caption-1-regular text-text-tertiary">对应问题：{textValue(item.issueId)}</p>}<p className="mt-2 text-body-regular text-text-secondary">{textValue(item.reason) || '未记录理由'}</p>{textValue(item.appliedAs) && <p className="mt-2 text-body-2-regular text-text-secondary">使用方式：{textValue(item.appliedAs)}</p>}{textValue(item.applicabilityBoundary) && <p className="mt-2 text-body-2-regular text-text-tertiary">适用边界：{textValue(item.applicabilityBoundary)}</p>}</section>)}{feasibility.map((item, index) => <section key={index} className="rounded-xl bg-tw-glass p-3"><p className="text-body-medium">{displayItemText(item, `可行性记录 ${index + 1}`)}</p></section>)}{textList(materialUseRecord?.unavailableIssueIds).map(issueId => <p key={issueId} className="text-body-2-regular text-text-tertiary">问题 {issueId} 的检索未连接或不可用；这不表示没有相关材料。</p>)}{!materialUse.length && !feasibility.length && <p className="text-body-regular text-text-secondary">没有材料采用或可行性记录。</p>}</div></details>

    <details className="rounded-2xl border border-border-button-default p-4"><summary className="cursor-pointer text-body-medium">未解决项与保留理由（{unresolved.length}）</summary><div className="mt-4 flex flex-col gap-2">{unresolved.length ? unresolved.map((item, index) => <p key={index} className="text-body-regular text-text-secondary">{displayItemText(item, `未解决项 ${index + 1}`)}</p>) : <p className="text-body-regular text-text-secondary">结果中没有列出未解决项；这不等同于文学质量已验收。</p>}</div></details>
  </div>;
}

function WholeRevisionDetails({ result, source, disposition, conflicted }: { result: RuntimeResult; source: Chapter[]; disposition: RuntimeBinding['resultDisposition']; conflicted: boolean }) {
  const whole = result.wholeRevision ?? {};
  const diagnosis = objectValue(whole.diagnosis) ?? {};
  const plan = objectValue(whole.plan) ?? {};
  const diff = objectValue(whole.diff) ?? {};
  const reread = objectValue(whole.reread);
  const adoption = objectValue(whole.adoption) ?? {};
  const findings = arrayValue(diagnosis.findings).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const planItems = arrayValue(plan.items).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const unresolved = arrayValue(whole.unresolvedItems).length ? arrayValue(whole.unresolvedItems) : arrayValue(reread?.unresolvedItems);
  const preservedStrengths = arrayValue(reread?.preservedStrengths);
  const rereadPresentation = wholeRevisionRereadPresentation(whole);
  const rereadReport = wholeRevisionRereadReport(whole);
  const sourceChapters = arrayValue(whole.sourceChapters).length ? arrayValue(whole.sourceChapters).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item)).map(item => ({ id: textValue(item.id), title: textValue(item.title), body: textValue(item.body) })).filter(item => item.id && item.title && item.body) : source;
  const changedIds = textList(diff.changedChapterIds);
  const atomicGroups = arrayValue(adoption.atomicGroups).map(objectValue).filter((item): item is Record<string, unknown> => Boolean(item));
  const candidate = result.chapters;
  return <div className="flex flex-col gap-5">
    <section className="rounded-2xl border border-border-button-default p-4"><p className="text-body-medium">候选状态：{{ candidate_ready: '候选已生成', candidate_ready_reread_incomplete: '候选已生成，独立复读未完成', no_change: '方案决定保留原稿' }[textValue(whole.status)] || '状态记录不完整'}</p><p className={rereadPresentation.status === 'complete' ? 'mt-2 text-body-regular text-text-secondary' : 'mt-2 text-body-regular text-text-error-primary'}>{rereadPresentation.status === 'complete' ? '独立复读记录声明覆盖全文；这只表示检查记录完整，不代表文学质量通过。' : rereadPresentation.status === 'bounded' ? `独立复读只完成限定覆盖，不能显示为全文复读完成。${rereadPresentation.omissions.length ? ` 未覆盖：${rereadPresentation.omissions.join('；')}` : ''}` : '独立复读未完成。候选仍可查看，但检查状态不能显示为通过。'}</p><p className="mt-2 text-body-regular text-text-secondary">复读报告提出：新增疑问 {rereadReport.introducedIssueCount} 项 · 未充分支持修改 {rereadReport.unsupportedChangeCount} 项。</p>{conflicted && <p className="mt-2 text-body-regular text-text-error-primary">当前工作稿与任务起点不一致，候选不可自动采纳。</p>}<p className="mt-2 text-caption-1-regular text-text-tertiary">实际变化章节：{changedIds.length ? changedIds.join('、') : '无'} · 采纳状态：{wholeRevisionDispositionLabel(disposition)}</p></section>
    <section><h3 className="mb-3 text-headline-medium">原稿与候选对比</h3><VersionComparison previous={{ id: 'whole-source', label: '任务起点原稿', date: '', chapters: sourceChapters }} current={candidate} beforeLabel="原稿" afterLabel="整稿候选" /></section>
    <details className="rounded-2xl border border-border-button-default p-4"><summary className="cursor-pointer text-body-medium">诊断与原文证据（{findings.length}）</summary><div className="mt-4 flex flex-col gap-4">{findings.length ? findings.map((item, index) => <section key={textValue(item.id) || index} className="rounded-xl bg-tw-glass p-4"><p className="text-body-medium">{textValue(item.observation) || `诊断 ${index + 1}`}</p><p className="mt-1 text-caption-1-regular text-text-tertiary">{textValue(item.claimType) || '未标明判断类型'} · {textValue(item.disposition) || '未标明处置'}</p>{textValue(item.suspectedCause) && <p className="mt-2 text-body-regular">推测原因：{textValue(item.suspectedCause)}</p>}<div className="mt-3"><EvidenceList value={item.evidence} /></div>{textList(item.preservation).map((line, i) => <p key={i} className="mt-2 text-body-2-regular text-text-secondary">保留：{line}</p>)}{textList(item.limitations).map((line, i) => <p key={i} className="mt-2 text-body-2-regular text-text-tertiary">边界：{line}</p>)}</section>) : <p className="text-body-regular text-text-secondary">没有形成可展示的诊断项。</p>}</div></details>
    <details className="rounded-2xl border border-border-button-default p-4"><summary className="cursor-pointer text-body-medium">修改方案与整体采纳范围（{planItems.length}）</summary><div className="mt-4 flex flex-col gap-4">{planItems.length ? planItems.map((item, index) => <section key={textValue(item.id) || index} className="rounded-xl bg-tw-glass p-4"><p className="text-body-medium">{textValue(item.action) || `方案 ${index + 1}`}</p><p className="mt-1 text-caption-1-regular text-text-tertiary">{textValue(item.decision) || '未标明决策'} · {textList(item.affectedChapterIds).join('、') || '未点名章节'}</p>{textValue(item.rationale) && <p className="mt-2 text-body-regular">理由：{textValue(item.rationale)}</p>}{textValue(item.expectedEffect) && <p className="mt-2 text-body-regular">预期作用：{textValue(item.expectedEffect)}</p>}{textList(item.risks).map((line, i) => <p key={i} className="mt-2 text-body-2-regular text-text-secondary">风险：{line}</p>)}{textList(item.preserve).map((line, i) => <p key={i} className="mt-2 text-body-2-regular text-text-secondary">保留：{line}</p>)}</section>) : <p className="text-body-regular text-text-secondary">方案决定保留原稿，或没有可安全执行的修改。</p>}{atomicGroups.length > 0 && <p className="text-body-2-regular text-text-secondary">关联修改按 {atomicGroups.length} 个整体组采纳，本界面不会拆分默认采纳。</p>}</div></details>
    <details className="rounded-2xl border border-border-button-default p-4"><summary className="cursor-pointer text-body-medium">未解决项与复读记录（{unresolved.length}）</summary><div className="mt-4 flex flex-col gap-4">{rereadReport.summary && <section><p className="text-body-2-medium">复读报告摘要</p><p className="mt-2 text-body-regular text-text-secondary">复读报告提出：{rereadReport.summary}</p></section>}{rereadReport.changeChecks.length > 0 && <section><p className="mb-2 text-body-2-medium">修改方案复读</p><div className="flex flex-col gap-3">{rereadReport.changeChecks.map((item, index) => <div key={item.planItemId || index} className="rounded-xl bg-tw-glass p-3"><p className="text-body-medium">方案 {item.planItemId || index + 1} · {{ supported: '复读报告称有证据支持', partly_supported: '复读报告称部分支持', not_supported: '复读报告称未获支持', uncertain: '复读报告仍不确定' }[item.assessment] || `复读报告判断：${item.assessment || '未记录'}`}</p>{item.reason && <p className="mt-2 text-body-regular text-text-secondary">{item.reason}</p>}<div className="mt-3"><EvidenceList value={item.evidence} /></div>{item.risks.map((risk, riskIndex) => <p key={riskIndex} className="mt-2 text-body-2-regular text-text-secondary">复读报告记录的风险：{risk}</p>)}</div>)}</div></section>}{rereadReport.introducedIssues.length > 0 && <section><p className="mb-2 text-body-2-medium">复读报告提出的新增疑问</p><div className="flex flex-col gap-3">{rereadReport.introducedIssues.map((item, index) => <div key={item.id || index} className="rounded-xl bg-tw-glass p-3"><p className="text-caption-1-regular text-text-tertiary">{item.type || '未标明类型'}</p><p className="mt-1 text-body-medium">{item.observation || `新增疑问 ${index + 1}`}</p><div className="mt-3"><EvidenceList value={item.evidence} /></div>{item.limitations.map((line, limitIndex) => <p key={limitIndex} className="mt-2 text-body-2-regular text-text-tertiary">复读报告限制：{line}</p>)}</div>)}</div></section>}{unresolved.length ? <section><p className="mb-2 text-body-2-medium">仍未解决</p>{unresolved.map((item, index) => { const row = objectValue(item); return <p key={index} className="mt-2 text-body-regular">{row ? textValue(row.observation) || textValue(row.issue) || textValue(row.reason) || `未解决项 ${index + 1}` : textValue(item)}</p>; })}</section> : <p className="text-body-regular text-text-secondary">记录中没有列出未解决项；这不等同于文学质量验收通过。</p>}{textList(preservedStrengths).map((line, index) => <p key={index} className="text-body-2-regular text-text-secondary">复读确认保留：{line}</p>)}{preservedStrengths.some(objectValue) && <section className="mt-1"><p className="mb-2 text-body-2-medium">复读确认保留的原文</p><EvidenceList value={preservedStrengths} /></section>}</div></details>
  </div>;
}

function DiffBody({ chapter, edits, mode }: { chapter: Chapter; edits: PendingEdit[]; mode: CompareMode }) {
  const body = chapter.body;
  const matches = edits.filter(edit => canApplyPendingEdit(edit, chapter)).map(edit => ({ edit, start: getEditStart(body, edit) })).filter(item => item.start >= 0).sort((a, b) => a.start - b.start);
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const { edit, start } of matches) {
    if (start < cursor) continue;
    nodes.push(<span key={`source-${cursor}`} data-source-start={cursor}>{body.slice(cursor, start)}</span>);
    nodes.push(mode === 'before' ? <mark key={edit.id} data-source-start={start} className="tw-manuscript-original">{edit.before}</mark> : mode === 'after' ? <ins key={edit.id}>{edit.after}</ins> : <span key={edit.id}><del data-source-start={start}>{edit.before}</del><ins>{edit.after}</ins></span>);
    cursor = start + edit.before.length;
  }
  nodes.push(<span key={`source-${cursor}`} data-source-start={cursor}>{body.slice(cursor)}</span>);
  return <>{nodes}</>;
}

function Suggestion({ edit, number, valid, onAccept, onReject }: { edit: PendingEdit; number: number; valid: boolean; onAccept: () => void; onReject: () => void }) {
  const [expanded, setExpanded] = useState(false);
  return <section className={cx('tw-manuscript-suggestion rounded-3xl border border-border-button-default', edit.status !== 'pending' && 'is-resolved')} aria-label={`修改建议 ${number}`}>
    <div className="tw-manuscript-suggestion-main"><span className="text-title-3-regular text-tw-warm">{String(number).padStart(2, '0')}</span><div className="min-w-0 flex-1"><p className="text-body-medium text-text-primary">{edit.reason}</p>{edit.status === 'pending' && !valid && <p className="mt-2 text-body-2-regular text-text-error-primary">原文已变化，请保留当前稿后重新提出建议。</p>}</div></div>
    {expanded && <div className="tw-manuscript-suggestion-detail"><div><span className="text-caption-1-medium text-text-tertiary">原文</span><p className="mt-2 whitespace-pre-wrap font-story text-headline-regular text-text-secondary">{edit.before}</p></div><div><span className="text-caption-1-medium text-tw-warm">建议</span><p className="mt-2 whitespace-pre-wrap font-story text-headline-regular text-text-primary">{edit.after}</p></div></div>}
    <div className="tw-manuscript-suggestion-actions"><Button variant="ghost" size="xs" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? '收起详情' : '查看详情'}</Button>{edit.status === 'pending' ? <><Button variant="secondary" size="small" onClick={onReject}>保留原文</Button><Button variant="primary" size="small" leadingIcon={RiCheckLine} disabled={!valid} onClick={onAccept}>采纳修改</Button></> : <span className="text-body-2-medium text-text-secondary">{edit.status === 'accepted' ? '已采纳' : '已保留原文'}</span>}</div>
  </section>;
}
