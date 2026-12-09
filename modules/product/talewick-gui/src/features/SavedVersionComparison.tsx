import {useLayoutEffect, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Select, SelectItem} from '@/components/base/select/select';
import {prepareHistoryComparison, canUseHistoryComparison, readHistoryComparisonSide, type HistoryComparisonPlan} from '@/model/history-comparison';
import type {Project, Version} from '@/model/types';
import {VersionComparison} from '@/features/VersionComparison';
import {SavedManuscriptPreview} from '@/features/SavedManuscriptPreview';
import {cx} from '@/utils/cx';

type Props = {
  source: Version;
  project: Project;
  onRestoreChapter?: (chapterId: string) => void;
};

function targets(project: Project, sourceId: string) {
  const idCounts = new Map<string, number>();
  const labelCounts = new Map<string, number>();
  for (const version of project.versions) {
    idCounts.set(version.id, (idCounts.get(version.id) ?? 0) + 1);
    labelCounts.set(version.label, (labelCounts.get(version.label) ?? 0) + 1);
  }
  const items = project.chapters.length ? [{id: 'current', label: '当前稿件'}] : [];
  project.versions.forEach((version, index) => {
    if (!version.id || version.id === sourceId || idCounts.get(version.id) !== 1) return;
    items.push({id: `saved:${version.id}`, label: labelCounts.get(version.label) === 1 && version.label !== '当前稿件'
      ? version.label : `${version.label}（存稿 ${index + 1}）`});
  });
  return items;
}

export function SavedVersionComparison(props: Props) {
  // Same-ID edits must invalidate the frozen plan, not silently prepare a new one.
  return <SavedComparisonSession key={JSON.stringify([props.project.id, props.source.id])} {...props}/>;
}

function SavedComparisonSession({source, project, onRestoreChapter}: Props) {
  const [session, setSession] = useState(() => {
    const targetKey = targets(project, source.id)[0]?.id ?? '';
    return {sourceId: source.id, targetKey, plan: targetKey ? prepareHistoryComparison(project, source.id, targetKey) : null};
  });
  const [invalidated, setInvalidated] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [readingSide, setReadingSide] = useState<'before' | 'after' | null>(null);
  const items = targets(project, session.sourceId);
  const usable = session.plan !== null && canUseHistoryComparison(project, session.plan);
  // Latch invalidation until the author explicitly prepares again, even if data later reverts.
  if (session.plan && !usable && !invalidated) setInvalidated(true);
  const reading = usable && !invalidated && session.plan && readingSide
    ? readHistoryComparisonSide(project, session.plan, readingSide) : null;
  if (readingSide && usable && !reading && !invalidated) setInvalidated(true);
  const ready = usable && !invalidated && (!readingSide || reading !== null);
  const selectedTarget = items.some(item => item.id === session.targetKey) ? session.targetKey : null;

  function prepare(sourceId: string, targetKey: string) {
    const plan = prepareHistoryComparison(project, sourceId, targetKey);
    setReadingSide(null);
    setSession({sourceId, targetKey, plan});
    setInvalidated(false);
    setAttempted(true);
    setGeneration(value => value + 1);
  }

  function swap(plan: HistoryComparisonPlan) {
    if (!ready || !plan.targetKey.startsWith('saved:')) return;
    prepare(plan.targetKey.slice('saved:'.length), `saved:${plan.sourceId}`);
  }

  const plan = session.plan;
  return <section aria-label="存稿对比" className="flex min-w-0 flex-col gap-4">
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-body-2-medium">对比目标</p>
      <Select aria-label="对比目标" selectedKey={selectedTarget} placeholder="请选择对比目标"
        isDisabled={items.length === 0} popoverIsNonModal={false} className="min-w-0 w-full"
        onSelectionChange={key => {
          if (key !== null) prepare(session.sourceId, String(key));
        }}>
        {items.map(item => <SelectItem key={item.id} id={item.id} textValue={item.label}>
          <span className="whitespace-normal wrap-anywhere">{item.label}</span>
        </SelectItem>)}
      </Select>
    </div>
    {items.length === 0 && <p role="status" className="text-body-2-regular text-text-secondary">暂无可对比目标。需要有正文的当前稿或另一份唯一存稿。</p>}
    {ready && plan ? <>
      <p className="wrap-anywhere text-body-2-medium">对比来源：{plan.beforeLabel}</p>
      {plan.targetKey.startsWith('saved:') && <Button type="button" variant="secondary" className="self-start" onClick={() => swap(plan)}>交换对比方向</Button>}
      <p className="text-body-2-regular text-text-secondary">交换方向只影响此处对比和对比报告，外层所选存稿及导出、新建入口不变。</p>
      <p className="text-body-2-regular text-text-secondary">阅读全文包含未变化章节。进入阅读会清除已准备的报告，返回差异对比时会重置筛选。</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => setReadingSide('before')}>阅读前侧全文</Button>
        <Button type="button" variant="secondary" onClick={() => setReadingSide('after')}>阅读后侧全文</Button>
      </div>
      {readingSide && reading ? <section aria-label="比较全文阅读" className="flex min-w-0 flex-col gap-3">
        <Button type="button" variant="secondary" className="self-start" onClick={() => {
          setReadingSide(null);
          setGeneration(value => value + 1);
        }}>返回差异对比</Button>
        <p className="wrap-anywhere text-body-2-medium">{readingSide === 'before' ? '前侧' : '后侧'}全文 · {reading.label}</p>
        <p className="wrap-anywhere text-body-2-regular text-text-secondary">{reading.kind === 'saved'
          ? `历史存稿 · 存稿日期：${reading.version.date || '未记录'}`
          : '已保存当前稿，不包含未保存编辑；未标注正文保存时间。'}</p>
        <ComparisonReadingPane key={`${generation}:${readingSide}`} version={reading.version}/>
      </section> : <VersionComparison key={generation} previous={plan.source} current={plan.target.chapters}
        currentTitle={plan.target.title} compareTitles beforeLabel={plan.beforeLabel} afterLabel={plan.afterLabel}
        onRestoreChapter={plan.targetKey === 'current' && plan.sourceId === source.id ? onRestoreChapter : undefined}/>}
    </> : <>
      {(plan !== null || attempted || items.length > 0) && <p role="alert" className="text-body-2-regular text-text-error-primary">对比来源已变化、移除或无效，请重新选择目标或重新对比。</p>}
      <Button type="button" variant="secondary" className="self-start" disabled={!selectedTarget}
        onClick={() => {if (selectedTarget) prepare(session.sourceId, selectedTarget);}}>重新对比</Button>
    </>}
  </section>;
}

// Ordinary history already owns the scrolling pane; the history-only dialog needs one here.
function ComparisonReadingPane({version}: {version: Version}) {
  const ref = useRef<HTMLDivElement>(null);
  const [parentPane, setParentPane] = useState(false);
  useLayoutEffect(() => {
    setParentPane(Boolean(ref.current?.parentElement?.closest('.tw-manuscript-version-body')));
  }, []);
  return <div ref={ref} className={cx('min-w-0', !parentPane && 'tw-manuscript-version-body overflow-y-auto overscroll-contain')}
    style={parentPane ? undefined : {maxHeight: '52dvh'}}>
    <SavedManuscriptPreview version={version}/>
  </div>;
}
