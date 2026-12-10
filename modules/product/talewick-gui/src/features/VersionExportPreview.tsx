import {useMemo, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Checkbox} from '@/components/base/checkbox/checkbox';
import {Input} from '@/components/base/input/input';
import {selectExportChapters, type VersionExportPlan} from '@/model/version-export';

type Props = {
  plan: VersionExportPlan;
  blocked: boolean;
  onDownload: (format: 'txt' | 'md' | 'html', missingTitle?: string, chapterIds?: readonly string[]) => boolean;
  onCancel: () => void;
};

export function VersionExportPreview(props: Props) {
  const {projectId, version} = props.plan;
  const sourceKey = JSON.stringify([
    projectId, version.id, version.label, version.date, version.title,
    version.chapters.map(chapter => [chapter.id, chapter.title, chapter.body]),
  ]);
  return <VersionExportSession key={sourceKey} {...props}/>;
}

function VersionExportSession({plan, blocked, onDownload, onCancel}: Props) {
  const [missingTitle, setMissingTitle] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => plan.version.chapters.map(chapter => chapter.id));
  const [downloadState, setDownloadState] = useState<'idle' | 'failed' | 'requested'>('idle');
  const chapters = useMemo(() => selectExportChapters(plan, selectedIds), [plan, selectedIds]);
  const selectedCount = chapters?.length ?? 0;
  const total = plan.version.chapters.length;
  const needsTitle = !plan.version.title?.trim();
  const disabled = blocked || selectedCount === 0 || (needsTitle && !missingTitle.trim());

  function changeSelection(ids: string[]) {
    if (blocked) return;
    setSelectedIds(ids);
    setDownloadState('idle');
  }

  function download(format: 'txt' | 'md' | 'html') {
    if (disabled || !chapters) return;
    setDownloadState('idle');
    try {
      const started = onDownload(format, needsTitle ? missingTitle.trim() : undefined, chapters.map(chapter => chapter.id));
      setDownloadState(started ? 'requested' : 'failed');
    } catch {
      setDownloadState('failed');
    }
  }

  return <section aria-label="导出所选存稿" className="flex min-w-0 flex-col gap-4">
    <h3 className="font-story text-title-3-medium">导出所选存稿</h3>
    <p className="wrap-anywhere text-body-regular">存稿「{plan.version.label}」，共 {total} 章。</p>
    <p className="wrap-anywhere text-body-regular">{needsTitle ? (plan.version.title === undefined ? '存稿未记录书名' : '存稿书名为空白') : `存稿书名「${plan.version.title}」`}</p>
    <p className="text-body-2-regular text-text-secondary">只导出所选存稿正文，不包含修改建议或评阅报告，不修改当前稿或原存稿。</p>
    <section aria-label="选择导出章节" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="small" disabled={blocked} onClick={() => changeSelection(plan.version.chapters.map(chapter => chapter.id))}>全选章节</Button>
        <Button type="button" variant="secondary" size="small" disabled={blocked} onClick={() => changeSelection([])}>清空选择</Button>
      </div>
      <div className="flex max-h-64 min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain rounded-xl border border-border-button-default p-3">
        {plan.version.chapters.map((chapter, index) => <Checkbox
          key={chapter.id}
          isSelected={selectedIds.includes(chapter.id)}
          isDisabled={blocked}
          className="w-full min-w-0 shrink-0 items-start [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
          onChange={selected => changeSelection(plan.version.chapters
            .filter(item => item.id === chapter.id ? selected : selectedIds.includes(item.id))
            .map(item => item.id))}
        >
          <span className="block whitespace-pre-wrap wrap-anywhere">第 {index + 1} 章 · {chapter.title.trim() ? chapter.title : '未命名章节（章名为空白）'}</span>
        </Checkbox>)}
      </div>
      <p role="status" className="text-body-2-medium">已选 {selectedCount} / {total} 章</p>
      <p className="text-body-2-regular text-text-secondary">{selectedCount === 0
        ? '请至少选择一章后下载。'
        : selectedCount === total
          ? '本次导出该存稿全部章节，按原存稿顺序排列。'
          : '本次仅导出已选章节，按原存稿顺序排列，不等于完整稿。'}</p>
      {selectedIds.length > 0 && chapters === null && !blocked &&
        <p role="alert" className="text-body-2-regular text-text-error-primary">所选章节无效，请返回存稿并重新打开导出。</p>}
    </section>
    {needsTitle && <div className="flex flex-col gap-2">
      <Input label="导出书名" value={missingTitle} isDisabled={blocked} onChange={value => {
        if (blocked) return;
        setMissingTitle(value);
        setDownloadState('idle');
      }}/>
      <p className="text-body-2-regular text-text-secondary">请填写导出书名，仅用于本次导出，不会补写存稿。</p>
    </div>}
    {blocked
      ? <p role="alert" className="text-body-medium text-text-error-primary">所选存稿已变化或已移除，请返回存稿并重新打开导出。</p>
      : downloadState === 'failed' && <p role="alert" className="text-body-medium text-text-error-primary">未能下载，请重试或返回存稿重新打开导出。</p>}
    {!blocked && downloadState === 'requested' && <p role="status" className="text-body-2-regular">已发起下载，请在浏览器下载列表中确认。</p>}
    <p className="text-body-2-regular text-text-secondary">HTML阅读包可离线按目录阅读和打印。文件包含正文，请私密保存；选章阅读包不是完整稿件备份。</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="primary" disabled={disabled} onClick={() => download('md')}>下载 Markdown</Button>
      <Button type="button" variant="secondary" disabled={disabled} onClick={() => download('txt')}>下载 TXT</Button>
      <Button type="button" variant="secondary" disabled={disabled} onClick={() => download('html')}>下载 HTML阅读包</Button>
      <Button type="button" variant="ghost" onClick={onCancel}>返回存稿</Button>
    </div>
  </section>;
}
