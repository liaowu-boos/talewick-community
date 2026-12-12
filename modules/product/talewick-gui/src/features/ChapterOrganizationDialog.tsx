import {useMemo, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import {DialogShell} from '@/features/shared';
import {SavedManuscriptPreview} from '@/features/SavedManuscriptPreview';
import {createOrganizationChapter, inspectChapterOrganization, type ChapterOrganizationPlan} from '@/model/chapter-organization';
import type {Chapter} from '@/model/types';
import './archive-manuscript-inspector.css';

type Props = {
  plan: ChapterOrganizationPlan;
  blocked: boolean;
  onConfirm: (chapters: Chapter[]) => {ok: boolean; error?: string};
  onClose: () => void;
};

export function ChapterOrganizationDialog(props: Props) {
  const {plan} = props;
  const key = JSON.stringify([plan.projectId, plan.title, plan.beforeVersionId, plan.afterVersionId,
    plan.chapters.map(chapter => [chapter.id, chapter.title, chapter.body])]);
  return <OrganizationSession key={key} {...props}/>;
}

function OrganizationSession({plan, blocked, onConfirm, onClose}: Props) {
  const [chapters, setChapters] = useState(() => structuredClone(plan.chapters));
  const [selectedId, setSelectedId] = useState(plan.chapters[0]?.id ?? '');
  const [newTitle, setNewTitle] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const locked = useRef(false);
  const closed = useRef(false);
  const inspected = useMemo(() => inspectChapterOrganization(plan, chapters), [plan, chapters]);
  const index = chapters.findIndex(chapter => chapter.id === selectedId);
  const disabled = blocked || saved;
  const canChange = !disabled && inspected !== null;
  if (blocked && reading) setReading(false);
  const showReading = reading && !disabled && inspected !== null;

  function change(next: Chapter[], nextId = selectedId) {
    if (!canChange || locked.current || closed.current) return;
    setChapters(next);
    setSelectedId(nextId);
    setError('');
    setReading(false);
  }

  function move(offset: number) {
    const nextIndex = index + offset;
    if (index < 0 || nextIndex < 0 || nextIndex >= chapters.length) return;
    const next = [...chapters];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    change(next);
  }

  function remove() {
    if (index < 0 || chapters.length <= 1) return;
    const next = chapters.filter((_, position) => position !== index);
    change(next, next[Math.min(index, next.length - 1)].id);
  }

  function add() {
    if (!canChange || locked.current || closed.current || index < 0 || chapters.length >= 300) return;
    const chapter = createOrganizationChapter(newTitle);
    if (!chapter) return;
    const next = [...chapters];
    next.splice(index + 1, 0, chapter);
    change(next, chapter.id);
    setNewTitle('');
  }

  function reset() {
    if (disabled || locked.current || closed.current) return;
    setChapters(structuredClone(plan.chapters));
    setSelectedId(plan.chapters[0]?.id ?? '');
    setNewTitle('');
    setReading(false);
    setError('');
  }

  function confirm() {
    if (disabled || !inspected?.changed || locked.current || closed.current) return;
    locked.current = true;
    setError('');
    try {
      const result = onConfirm(structuredClone(chapters));
      if (!result.ok) {
        setError(result.error || '未能保存章节整理，请重试。');
        locked.current = false;
      } else {
        setSaved(true);
        setReading(false);
      }
    } catch {
      setError('未能保存章节整理，请重试。');
      locked.current = false;
    }
  }

  function close() {closed.current = true; onClose();}

  return <DialogShell title="整理章节" open onClose={close} className={showReading ? 'tw-archive-inspection-dialog' : undefined}>
    {showReading ? <section aria-label="整理后全文预览" className="tw-archive-inspector">
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => setReading(false)}>返回章节整理</Button>
        <Button type="button" variant="ghost" onClick={close}>取消整理</Button>
      </div>
      <p className="shrink-0 text-body-2-regular text-text-secondary">这是待确认的整理结果，尚未保存。</p>
      <div className="tw-manuscript-version-body tw-archive-inspector-body">
        <SavedManuscriptPreview version={{id:'chapter-organization-preview',label:'整理后预览',date:'',title:plan.title,chapters}}/>
      </div>
    </section> : <section aria-label="章节整理设置" className="flex min-w-0 flex-col gap-4">
      <p className="text-body-2-regular text-text-secondary">仅整理当前已保存稿件的章序，新增空白章或移出章节；原章名和正文不编辑。请先保存其他未保存草稿，并处理待审修改或正在进行的任务。</p>
      <Select aria-label="选择整理章节" selectedKey={index >= 0 ? selectedId : null} isDisabled={!canChange}
        popoverIsNonModal={false} className="min-w-0 w-full"
        onSelectionChange={key => {if (canChange && !locked.current && key !== null) setSelectedId(String(key));}}>
        {chapters.map((chapter, position) => {
          const label = `${position + 1}. ${chapter.title.trim() || '未命名章节'}`;
          return <SelectItem id={chapter.id} key={chapter.id} textValue={label}><span className="whitespace-normal wrap-anywhere">{label}</span></SelectItem>;
        })}
      </Select>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={!canChange || index <= 0} onClick={() => move(-1)}>上移一章</Button>
        <Button type="button" variant="secondary" disabled={!canChange || index < 0 || index >= chapters.length - 1} onClick={() => move(1)}>下移一章</Button>
        <Button type="button" variant="secondary" disabled={!canChange || index < 0 || chapters.length <= 1} onClick={remove}>移出当前稿</Button>
      </div>
      <form className="flex min-w-0 flex-col gap-2" onSubmit={event => {event.preventDefault(); add();}}>
        <Input label="新章节名称" value={newTitle} isDisabled={!canChange || chapters.length >= 300}
          onChange={value => {if (canChange && !locked.current) {setNewTitle(value); setError('');}}}/>
        <Button type="submit" variant="secondary" className="self-start"
          disabled={!canChange || index < 0 || !newTitle.trim() || chapters.length >= 300}>在所选章后新增</Button>
        <p className="text-body-2-regular text-text-secondary">新章正文为空，确认后可继续编辑。至少保留 1 章，最多 300 章。</p>
      </form>
      <Button type="button" variant="secondary" className="self-start" disabled={disabled} onClick={reset}>重置整理</Button>
      {inspected && <section aria-label="章节整理摘要" className="flex flex-col gap-2">
        <p role="status" className="text-body-medium">整理后共 {chapters.length} 章 · 新增 {inspected.added.length} 章 · 移出 {inspected.removed.length} 章</p>
        <p className="text-body-2-regular">{!inspected.changed ? '尚无变化。' : inspected.reordered ? '保留章节的相对顺序已调整。' : '保留章节的相对顺序未改变。'}</p>
        {inspected.removed.length > 0 && <div className="flex flex-col gap-2">
          <p className="text-body-2-medium">待移出当前稿的章节</p>
          <ul className="max-h-40 list-disc overflow-y-auto pl-6 text-body-2-regular">
            {inspected.removed.map(chapter => <li key={chapter.id} className="wrap-anywhere">{plan.chapters.findIndex(item => item.id === chapter.id) + 1}. {chapter.title.trim() || '未命名章节'}</li>)}
          </ul>
        </div>}
      </section>}
      <p className="text-body-2-regular text-text-secondary">确认并保存成功时，会同时保存整理前后的两份完整存稿；移出的章节仍可从整理前存稿取回。历史报告仍绑定旧稿，不代表整理后的稿件通过评阅。</p>
      {blocked ? <p role="alert" className="text-body-2-regular text-text-error-primary">稿件或处理状态已变化，当前整理不可保存。请取消整理，保存草稿并处理任务后重新打开。</p>
        : !inspected ? <p role="alert" className="text-body-2-regular text-text-error-primary">整理结果无效，请重置整理或取消后重新打开。</p>
        : error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
      {saved && <p role="status" className="text-body-medium">章节整理已保存。</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={!canChange} onClick={() => setReading(true)}>预览整理后全文</Button>
        <Button type="button" variant="primary" disabled={disabled || !inspected?.changed} onClick={confirm}>确认并保存章节整理</Button>
        <Button type="button" variant="ghost" onClick={close}>取消整理</Button>
      </div>
    </section>}
  </DialogShell>;
}
