import {Fragment, useEffect, useMemo, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import {buildComparisonOverview, filterComparisonEntries, type ChangeFilter, type ComparisonEntry} from '@/model/comparison-overview';
import {diffVersionText} from '@/model/version-text-diff';
import type {Chapter, Version} from '@/model/types';
import {ComparisonReportExport} from './ComparisonReportExport';

type Labels = {beforeLabel: string; afterLabel: string};
type BodyProps = Labels & {before?: Chapter; after?: Chapter};

function BodyComparison({before, after, beforeLabel, afterLabel}: BodyProps) {
  const oldText = before?.body ?? '';
  const newText = after?.body ?? '';
  const segments = useMemo(() => diffVersionText(oldText, newText), [oldText, newText]);

  function side(label: string, chapter: Chapter, kind: 'delete' | 'insert') {
    return <section aria-label={`${label}正文`} className="min-w-0">
      <h5 className="mb-2 text-body-2-medium">{label}</h5>
      {chapter.body.length === 0 ? <p className="text-caption-1-regular text-text-secondary">正文为空</p> :
        <p className="whitespace-pre-wrap break-words font-story text-headline-regular">{segments.map((part, index) => {
          if (part.kind === 'equal') return <Fragment key={index}>{part.text}</Fragment>;
          if (part.kind !== kind) return null;
          return kind === 'delete' ? <del key={index}>{part.text}</del> : <ins key={index}>{part.text}</ins>;
        })}</p>}
    </section>;
  }

  return <div className="grid gap-4 md:grid-cols-2">
    {before && side(beforeLabel, before, 'delete')}
    {after && side(afterLabel, after, 'insert')}
  </div>;
}

function ChapterText(props: BodyProps) {
  const [expanded, setExpanded] = useState(false);
  const length = Math.max(props.before?.body.length ?? 0, props.after?.body.length ?? 0);
  if (length <= 1200) return <BodyComparison {...props}/>;
  return <details onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer text-body-2-medium">查看整章正文差异</summary>
    {expanded && <div className="mt-3"><BodyComparison {...props}/></div>}
  </details>;
}

type Props = {
  previous: Version;
  current: Chapter[];
  currentTitle?: string;
  compareTitles?: boolean;
  beforeLabel?: string;
  afterLabel?: string;
  onRestoreChapter?: (chapterId: string) => void;
};

const filterLabels: Record<ChangeFilter, string> = {
  all: '全部变化',
  added: '新增章节',
  removed: '删除章节',
  renamed: '章节改名',
  edited: '正文修改',
  moved: '章节移动',
};
const filters = Object.keys(filterLabels) as ChangeFilter[];

function entryLabel(entry: ComparisonEntry, beforeLabel: string, afterLabel: string) {
  const title = (entry.after ?? entry.before)?.title.trim() || '未命名章节';
  const beforePosition = entry.before ? `第 ${entry.beforeIndex + 1} 章` : '无此章';
  const afterPosition = entry.after ? `第 ${entry.afterIndex + 1} 章` : '无此章';
  return `${title}（${beforeLabel}${beforePosition} → ${afterLabel}${afterPosition}）`;
}

function scrollContainer(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent) {
    const overflow = getComputedStyle(parent).overflowY;
    if (['auto', 'scroll', 'overlay'].includes(overflow) && parent.scrollHeight > parent.clientHeight + 1) return parent;
    parent = parent.parentElement;
  }
  return null;
}

export function VersionComparison(props: Props) {
  const {previous, current, currentTitle, compareTitles, beforeLabel, afterLabel} = props;
  const sourceKey = JSON.stringify([
    previous.id, previous.label, previous.date, previous.title,
    previous.chapters.map(chapter => [chapter.id, chapter.title, chapter.body]),
    currentTitle, current.map(chapter => [chapter.id, chapter.title, chapter.body]),
    compareTitles ?? currentTitle !== undefined,
    beforeLabel ?? '历史版本', afterLabel ?? '当前稿件',
  ]);
  return <ComparisonSession key={sourceKey} {...props}/>;
}

function ComparisonSession({previous, current, currentTitle, compareTitles = currentTitle !== undefined, beforeLabel = '历史版本', afterLabel = '当前稿件', onRestoreChapter}: Props) {
  const overview = useMemo(() => buildComparisonOverview(
    {title: previous.title, chapters: previous.chapters}, {title: currentTitle, chapters: current},
  ), [previous, current, currentTitle]);
  const {titleStatus, orderChanged, entries, counts} = overview;
  const [filter, setFilter] = useState<ChangeFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [contentRevision, setContentRevision] = useState(0);
  const visibleEntries = useMemo(() => filterComparisonEntries(entries, filter, query), [entries, filter, query]);
  const headings = useRef<Array<HTMLHeadingElement | null>>([]);
  const toolbar = useRef<HTMLDivElement | null>(null);
  const filterInput = useRef<HTMLInputElement | null>(null);
  const focusRequest = useRef(0);

  useEffect(() => () => { focusRequest.current++; }, []);

  function resetNavigation() {
    focusRequest.current++;
    setSelectedIndex(0);
    setContentRevision(value => value + 1);
  }

  function focusTarget(target: () => HTMLElement | null | undefined, heading: boolean) {
    const request = ++focusRequest.current;
    requestAnimationFrame(() => {
      if (request !== focusRequest.current) return;
      const element = target();
      if (!element) return;
      element.focus({preventScroll: true});
      const container = scrollContainer(element);
      if (!container) return;
      const containerTop = container.getBoundingClientRect().top;
      const padding = parseFloat(getComputedStyle(container).paddingTop) || 0;
      const offset = padding + 16 + (heading ? toolbar.current?.getBoundingClientRect().height ?? 0 : 0);
      const firstLine = element.getClientRects()[0] ?? element.getBoundingClientRect();
      container.scrollTo({top: container.scrollTop + firstLine.top - containerTop - offset, behavior: 'instant'});
    });
  }

  function locate(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= visibleEntries.length) return;
    setSelectedIndex(index);
    focusTarget(() => headings.current[index], true);
  }

  function clearFilters() {
    setFilter('all');
    setQuery('');
    resetNavigation();
  }

  return <section aria-label={`${beforeLabel}与${afterLabel}的版本比较`} className="flex min-w-0 flex-col gap-4">
    <p className="text-body-2-medium">比较方向：从{beforeLabel}到{afterLabel}</p>
    {compareTitles && titleStatus === 'changed' && <p className="text-body-regular">书名变更：<del>{previous.title}</del> → <ins>{currentTitle}</ins></p>}
    {compareTitles && titleStatus === 'unknown' && <p className="text-body-2-regular text-text-secondary">存稿的书名记录不全，无法核对书名。</p>}
    {orderChanged && <p className="text-body-2-medium">章节顺序已调整。</p>}
    <section aria-label="差异总览" className="flex flex-col gap-2">
      <h3 className="text-headline-medium">差异总览</h3>
      <p className="text-body-2-medium">共 {counts.all} 章有变化。</p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-body-2-regular text-text-secondary">
        {filters.filter(kind => kind !== 'all').map(kind => <span key={kind}>{filterLabels[kind]} {counts[kind]}</span>)}
      </p>
      {entries.length > 0 && <p className="text-caption-1-regular text-text-secondary">同一章节可属于多种变化，全部变化按章节去重。</p>}
    </section>
    <ComparisonReportExport input={{previous, current, currentTitle, compareTitles, beforeLabel, afterLabel}}/>
    {entries.length === 0 && <p className="text-body-2-regular text-text-secondary">
      {compareTitles && titleStatus === 'changed'
        ? '仅书名有变化，章节顺序、章名和正文均相同。'
        : compareTitles && titleStatus === 'same'
          ? '书名、章节顺序、章名和正文均相同。'
          : '章节顺序、章名和正文均相同。'}
    </p>}
    {entries.length > 0 && <>
      <section aria-label="差异导航" className="flex min-w-0 flex-col gap-3">
        <Select aria-label="变化类型" selectedKey={filter} popoverIsNonModal={false} triggerClassName="w-full"
          onSelectionChange={key => {
            if (key === null || !filters.includes(String(key) as ChangeFilter)) return;
            setFilter(String(key) as ChangeFilter);
            resetNavigation();
          }}>
          {filters.map(kind => <SelectItem key={kind} id={kind} textValue={`${filterLabels[kind]}（${counts[kind]}）`}>
            {filterLabels[kind]}（{counts[kind]}）
          </SelectItem>)}
        </Select>
        <p className="text-caption-1-regular text-text-secondary">仅匹配两侧章名，区分大小写，忽略查询首尾空白；不查正文。</p>
        <Input ref={filterInput} aria-label="按章名筛选差异" placeholder="匹配前后章名，区分大小写" value={query}
          onChange={value => { setQuery(value); resetNavigation(); }}/>
        <Select aria-label="选择差异章节" selectedKey={visibleEntries.length ? String(selectedIndex) : null}
          isDisabled={visibleEntries.length === 0} placeholder="暂无匹配差异" popoverIsNonModal={false} triggerClassName="w-full"
          onSelectionChange={key => {
            if (key === null) return;
            const index = Number(key);
            if (!Number.isInteger(index) || index < 0 || index >= visibleEntries.length) return;
            focusRequest.current++;
            setSelectedIndex(index);
          }}>
          {visibleEntries.map((entry, index) => {
            const label = `${index + 1}. ${entryLabel(entry, beforeLabel, afterLabel)}`;
            return <SelectItem key={index} id={String(index)} textValue={label}>{label}</SelectItem>;
          })}
        </Select>
        <Button type="button" variant="ghost" size="small" className="self-start" onClick={clearFilters}>清除差异筛选</Button>
        <p role="status" className="text-body-2-regular text-text-secondary">{visibleEntries.length
          ? `已选第 ${selectedIndex + 1} / ${visibleEntries.length} 项差异`
          : '没有符合筛选条件的差异章节，请调整或清除筛选。'}</p>
      </section>
      <div ref={toolbar} className="sticky top-0 z-10 flex flex-wrap gap-2 bg-background-primary-default py-2">
        <Button type="button" variant="secondary" size="small" disabled={!visibleEntries.length} onClick={() => locate(selectedIndex)}>定位此项</Button>
        <Button type="button" variant="secondary" size="small" disabled={!visibleEntries.length || selectedIndex === 0} onClick={() => locate(selectedIndex - 1)}>上一项差异</Button>
        <Button type="button" variant="secondary" size="small" disabled={!visibleEntries.length || selectedIndex >= visibleEntries.length - 1} onClick={() => locate(selectedIndex + 1)}>下一项差异</Button>
      </div>
    </>}
    <div key={contentRevision} className="flex min-w-0 flex-col gap-4">
      {visibleEntries.map((entry, index) => {
        const {id, before, after, beforeIndex, afterIndex, moved} = entry;
        const title = (after ?? before)?.title || '未命名章节';
        return <section key={id} className="tw-manuscript-history-change flex min-w-0 flex-col gap-3">
          <h4 ref={element => { headings.current[index] = element; }} tabIndex={-1}
            aria-label={entryLabel(entry, beforeLabel, afterLabel)}
            className="min-h-8 whitespace-pre-wrap wrap-anywhere font-story text-title-3-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{title}</h4>
          <p className="text-caption-1-regular text-text-secondary">{beforeLabel}{before ? `第 ${beforeIndex + 1} 章` : '无此章'} → {afterLabel}{after ? `第 ${afterIndex + 1} 章` : '无此章'}</p>
          {!((after ?? before)?.title.trim()) && <p className="text-caption-1-regular text-text-secondary">章名为空白。</p>}
          {!before && after && <p className="text-body-2-medium">新增章节 · {afterLabel}第 {afterIndex + 1} 章</p>}
          {before && !after && <p className="text-body-2-medium">删除章节 · {beforeLabel}第 {beforeIndex + 1} 章</p>}
          {before && after && before.title !== after.title && <p className="text-body-regular">章节改名：<del>{before.title}</del> → <ins>{after.title}</ins></p>}
          {before && after && moved && <p className="text-body-2-medium">{beforeIndex === afterIndex
            ? `两个版本中均为第 ${afterIndex + 1} 章，与其他章节的相对顺序已变。`
            : <>章节移动：{beforeLabel}第 {beforeIndex + 1} 章 → {afterLabel}第 {afterIndex + 1} 章</>}</p>}
          {before?.body !== after?.body && <ChapterText before={before} after={after} beforeLabel={beforeLabel} afterLabel={afterLabel}/>}
          {onRestoreChapter && before && after && (before.title !== after.title || before.body !== after.body) &&
            <Button type="button" variant="secondary" size="small" className="self-start" onClick={() => onRestoreChapter(id)}>恢复本章</Button>}
          <Button type="button" variant="ghost" size="small" className="self-start"
            onClick={() => focusTarget(() => filterInput.current, false)}>返回差异导航</Button>
        </section>;
      })}
    </div>
  </section>;
}
