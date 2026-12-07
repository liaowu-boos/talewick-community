import {useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Checkbox} from '@/components/base/checkbox/checkbox';
import {Input} from '@/components/base/input/input';
import type {VersionForkPlan} from '@/model/version-fork';

type Props = {
  plan: VersionForkPlan;
  blocked: boolean;
  onConfirm: (title: string, chapterIds?: readonly string[]) => boolean;
  onCancel: () => void;
};

export function VersionForkPreview(props: Props) {
  const {projectId, newProjectId, fallbackTitle, source} = props.plan;
  const sourceKey = JSON.stringify([
    projectId, newProjectId, fallbackTitle, source.id, source.label, source.date, source.title,
    source.chapters.map(chapter => [chapter.id, chapter.title, chapter.body]),
  ]);
  return <VersionForkSession key={sourceKey} {...props}/>;
}

function VersionForkSession({plan, blocked, onConfirm, onCancel}: Props) {
  const [title, setTitle] = useState(`${plan.fallbackTitle}（副本）`);
  const [selectedIds, setSelectedIds] = useState(() => plan.source.chapters.map(chapter => chapter.id));
  const [failed, setFailed] = useState(false);
  const sourceIds = new Set(plan.source.chapters.map(chapter => chapter.id));
  const selected = new Set(selectedIds);
  const validSelection = sourceIds.size === plan.source.chapters.length
    && plan.source.chapters.every(chapter => typeof chapter.id === 'string' && chapter.id.length > 0)
    && selected.size === selectedIds.length && selectedIds.every(id => sourceIds.has(id));
  const orderedIds = validSelection
    ? plan.source.chapters.filter(chapter => selected.has(chapter.id)).map(chapter => chapter.id)
    : [];
  const selectedCount = orderedIds.length;
  const total = plan.source.chapters.length;
  const disabled = blocked || !title.trim() || !validSelection || selectedCount === 0;

  function changeSelection(ids: string[]) {
    if (blocked) return;
    setSelectedIds(ids);
    setFailed(false);
  }

  return <section aria-label="从存稿新建作品" className="flex min-w-0 flex-col gap-4">
    <h3 className="font-story text-title-3-medium">从存稿新建作品</h3>
    <p className="wrap-anywhere text-body-regular">来源存稿「{plan.source.label}」，共 {total} 章。</p>
    <p className="wrap-anywhere text-body-regular">{plan.source.title === undefined
      ? '存稿未记录书名'
      : plan.source.title.trim() ? `存稿书名「${plan.source.title}」` : '存稿书名为空白'}</p>
    <p className="text-body-2-regular text-text-secondary">复制此存稿中所选章节的正文，原作品不变。旧评阅报告、任务和待审修改不复制。</p>
    <form className="flex min-w-0 flex-col gap-4" onSubmit={event => {
      event.preventDefault();
      if (disabled) return;
      setFailed(false);
      try {
        setFailed(!onConfirm(title.trim(), orderedIds));
      } catch {
        setFailed(true);
      }
    }}>
      <section aria-label="选择新作品章节" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="small" disabled={blocked} onClick={() => changeSelection(plan.source.chapters.map(chapter => chapter.id))}>全选章节</Button>
          <Button type="button" variant="secondary" size="small" disabled={blocked} onClick={() => changeSelection([])}>清空选择</Button>
        </div>
        <div className="flex max-h-64 min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain rounded-xl border border-border-button-default p-3">
          {plan.source.chapters.map((chapter, index) => <Checkbox
            key={index}
            isSelected={selected.has(chapter.id)}
            isDisabled={blocked}
            className="w-full min-w-0 shrink-0 items-start [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
            onChange={checked => changeSelection(plan.source.chapters
              .filter(item => item.id === chapter.id ? checked : selected.has(item.id))
              .map(item => item.id))}
          >
            <span className="block whitespace-pre-wrap wrap-anywhere">第 {index + 1} 章 · {chapter.title.trim() ? chapter.title : '未命名章节（章名为空白）'}</span>
          </Checkbox>)}
        </div>
        <p role="status" className="text-body-2-medium">已选 {selectedCount} / {total} 章</p>
        <p className="text-body-2-regular text-text-secondary">{selectedCount === 0
          ? '请至少选择一章后新建作品。'
          : selectedCount === total
            ? '新作品将包含此存稿全部章节，按原存稿顺序排列。'
            : '新作品仅包含已选章节，按原存稿顺序排列，不等于完整存稿。'}</p>
        {!validSelection && !blocked && <p role="alert" className="text-body-2-regular text-text-error-primary">所选章节无效，请取消新建并重新选择存稿。</p>}
      </section>
      <Input label="新作品名称" value={title} isDisabled={blocked} onChange={value => {
        if (blocked) return;
        setTitle(value);
        setFailed(false);
      }}/>
      <p className="text-body-2-regular text-text-secondary">新作品名称仅用于新建的独立作品，不会修改原存稿。</p>
      {blocked
        ? <p role="alert" className="text-body-medium text-text-error-primary">预览已过期，请取消新建并重新选择存稿。</p>
        : failed && <p role="alert" className="text-body-medium text-text-error-primary">未能新建作品，请重试或取消新建并重新选择存稿。</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={disabled}>确认新建作品</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>取消新建</Button>
      </div>
    </form>
  </section>;
}
