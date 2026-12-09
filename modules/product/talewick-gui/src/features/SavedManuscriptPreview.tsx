import {Fragment, useEffect, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import {findManuscriptMatches, type ManuscriptMatch} from '@/model/manuscript-find';
import type {Version} from '@/model/types';
import {cx} from '@/utils/cx';

export function SavedManuscriptPreview({version}: {version: Version}) {
  // Include content so even an in-place update cannot reuse old match offsets.
  return <SavedManuscriptSession key={JSON.stringify(version)} version={version}/>;
}

function SavedManuscriptSession({version}: {version: Version}) {
  const [index, setIndex] = useState(0);
  const [located, setLocated] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [multilinePaste, setMultilinePaste] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof findManuscriptMatches> | null>(null);
  const [selectedMatch, setSelectedMatch] = useState(-1);
  const headings = useRef<Array<HTMLHeadingElement | null>>([]);
  const marks = useRef<Array<HTMLElement | null>>([]);
  const navigation = useRef<HTMLElement | null>(null);
  const searchNavigation = useRef<HTMLDivElement | null>(null);
  const searchButton = useRef<HTMLButtonElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const composing = useRef(false);
  const focusRequest = useRef(0);
  const count = version.chapters.length;

  useEffect(() => () => { focusRequest.current++; }, []);

  function focusInPane(target: () => HTMLElement | null | undefined, placement: 'text' | 'control' = 'text') {
    const request = ++focusRequest.current;
    // Wait for new marks to render and for chapter Select focus restoration.
    requestAnimationFrame(() => {
      if (request !== focusRequest.current) return;
      const element = target();
      if (!element) return;
      const body = element.closest('.tw-manuscript-version-body');
      element.focus({preventScroll: true});
      if (!body) return;
      // The reading pane can sit below controls in a scrolling dialog. Make
      // the pane visible in its ancestors before locating text within it.
      body.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
      const bodyStyle = getComputedStyle(body);
      const topPadding = parseFloat(bodyStyle.paddingTop) || 0;
      const bodyRect = body.getBoundingClientRect();
      const firstLine = element.getClientRects()[0] ?? element.getBoundingClientRect();
      if (placement === 'control' && firstLine.top >= bodyRect.top + topPadding
        && firstLine.bottom <= bodyRect.bottom - (parseFloat(bodyStyle.paddingBottom) || 0)) return;
      const toolbar = searchNavigation.current ?? navigation.current;
      const toolbarHeight = placement === 'text' ? toolbar?.getBoundingClientRect().height ?? 0 : 0;
      const offset = toolbarHeight + topPadding + 16;
      body.scrollTo({top: body.scrollTop + firstLine.top - bodyRect.top - offset, behavior: 'instant'});
    });
  }

  function locate(nextIndex: number) {
    if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= count) return;
    setIndex(nextIndex);
    setLocated(true);
    focusInPane(() => headings.current[nextIndex]);
  }

  function changeQuery(value: string) {
    focusRequest.current++;
    setQuery(value);
    setMultilinePaste(false);
    setResult(null);
    setSelectedMatch(-1);
  }

  function search() {
    if (composing.current || query.length === 0) return;
    setMultilinePaste(false);
    const next = findManuscriptMatches(version.chapters, query);
    setResult(next);
    setSelectedMatch(next.matches.length > 0 ? 0 : -1);
    focusRequest.current++;
    if (next.matches.length > 0) {
      setIndex(next.matches[0].chapterIndex);
      setLocated(true);
      focusInPane(() => marks.current[0]);
    }
  }

  function locateMatch(nextMatch: number) {
    const match = result?.matches[nextMatch];
    if (!match) return;
    setSelectedMatch(nextMatch);
    setIndex(match.chapterIndex);
    setLocated(true);
    focusInPane(() => marks.current[nextMatch]);
  }

  function renderText(text: string, chapterIndex: number, field: ManuscriptMatch['field']) {
    if (!result?.matches.length) return text;
    let cursor = 0;
    const parts = result.matches.map((match, matchIndex) => {
      if (match.chapterIndex !== chapterIndex || match.field !== field) return null;
      const before = text.slice(cursor, match.start);
      cursor = match.end;
      const selected = matchIndex === selectedMatch;
      return <Fragment key={matchIndex}>{before}<mark
        ref={element => { marks.current[matchIndex] = element; }}
        data-search-match={matchIndex}
        aria-current={selected ? 'true' : undefined}
        tabIndex={selected ? -1 : undefined}
        className={cx('bg-status-yellow-background text-status-yellow-text box-decoration-clone',
          selected && 'outline-2 outline-border-focus-ring')}
      >{text.slice(match.start, match.end)}</mark></Fragment>;
    });
    return <>{parts}{text.slice(cursor)}</>;
  }

  return <div className="min-w-0">
    <h3 className="mb-6 font-story text-display-4-regular">{version.title ?? '存稿未记录书名'}</h3>
    <section ref={navigation} aria-label="存稿章节导航"
      className={cx('mb-6 flex flex-col gap-3 bg-background-primary-default', !searchOpen && 'sticky top-0 z-10')}>
      <Select
        aria-label="跳转存稿章节"
        popoverIsNonModal={false}
        selectedKey={count > 0 ? String(index) : null}
        isDisabled={count === 0}
        placeholder="暂无章节"
        onSelectionChange={key => { if (key !== null) locate(Number(key)); }}
        triggerClassName="w-full"
      >
        {version.chapters.map((chapter, chapterIndex) => {
          const label = `${chapterIndex + 1}. ${chapter.title.trim() || '未命名章节'}`;
          return <SelectItem key={chapterIndex} id={String(chapterIndex)} textValue={label}>{label}</SelectItem>;
        })}
      </Select>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={count === 0 || index === 0} onClick={() => locate(index - 1)}>上一章</Button>
        <Button type="button" variant="secondary" disabled={index >= count - 1} onClick={() => locate(index + 1)}>下一章</Button>
        {!searchOpen && <Button ref={searchButton} type="button" variant="secondary" onClick={() => {
          setSearchOpen(true);
          focusInPane(() => searchInput.current, 'control');
        }}>查找本稿</Button>}
      </div>
      <p role="status" className="text-body-2-regular text-text-secondary">{located ? `已定位第 ${index + 1} / ${count} 章` : `共 ${count} 章`}</p>
    </section>
    <section aria-label={searchOpen ? '存稿内查找' : undefined}>
      {searchOpen && <>
        <form className="mb-3 flex flex-col gap-2"
          onPasteCapture={event => {
            const text = event.clipboardData.getData('text');
            if (text.includes('\r') || text.includes('\n')) {
              event.preventDefault();
              focusRequest.current++;
              setMultilinePaste(true);
            }
          }}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDownCapture={event => {
            if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
          }}
          onSubmit={event => { event.preventDefault(); search(); }}>
          <p className="text-body-2-regular text-text-secondary">单行精确查找，区分大小写并保留空格；仅查章名与正文。</p>
          <Input ref={searchInput} aria-label="查找章名或正文" value={query} onChange={changeQuery}/>
          {multilinePaste && <p role="alert" className="text-body-2-regular text-text-error-primary">暂不支持跨行查找，请输入同一行的文字。</p>}
          <Button type="submit" variant="secondary" size="small" className="self-start" disabled={query.length === 0}>查找</Button>
        </form>
        <div ref={searchNavigation} className="sticky top-0 z-10 mb-4 flex flex-col gap-2 bg-background-primary-default py-2">
          {result?.truncated && <p role="status" className="text-body-2-regular text-text-secondary">仅显示前 500 处，请缩小查找范围</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="small" disabled={selectedMatch <= 0} onClick={() => locateMatch(selectedMatch - 1)}>上一处</Button>
            <Button type="button" variant="secondary" size="small" disabled={!result || selectedMatch < 0 || selectedMatch >= result.matches.length - 1} onClick={() => locateMatch(selectedMatch + 1)}>下一处</Button>
            {result && <p role="status" className="text-body-2-regular text-text-secondary">{result.matches.length > 0
              ? `第 ${selectedMatch + 1} / ${result.matches.length} 处` : '未找到匹配文字'}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" size="small" onClick={() => {
              changeQuery('');
              focusInPane(() => searchInput.current, 'control');
            }}>清除查找</Button>
            <Button type="button" variant="ghost" size="small" onClick={() => {
              changeQuery('');
              composing.current = false;
              setSearchOpen(false);
              focusInPane(() => searchButton.current, 'control');
            }}>收起查找</Button>
          </div>
        </div>
      </>}
      {version.chapters.map((chapter, chapterIndex) => <section key={chapterIndex} className="mb-8">
        <h4
          ref={element => { headings.current[chapterIndex] = element; }}
          tabIndex={-1}
          aria-label={chapter.title.trim() ? undefined : `第 ${chapterIndex + 1} 章（未命名章节）`}
          className="min-h-8 mb-4 whitespace-pre-wrap font-story text-title-3-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >{renderText(chapter.title, chapterIndex, 'title')}</h4>
        <p className="whitespace-pre-wrap font-story text-headline-regular text-text-secondary">{renderText(chapter.body, chapterIndex, 'body')}</p>
      </section>)}
    </section>
  </div>;
}
