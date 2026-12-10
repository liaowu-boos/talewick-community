import {SavedVersionComparison} from './SavedVersionComparison';
import {useState} from 'react';
import {flushSync} from 'react-dom';
import {VersionForkPreview} from './VersionForkPreview';
import {prepareVersionFork, canApplyVersionFork, appendVersionFork, type VersionForkPlan} from '@/model/version-fork';
import {Button} from '@/components/base/buttons/button';
import type {Project} from '@/model/types';
import {canExportVersion, prepareVersionExport, renderVersionExport, type VersionExportPlan} from '@/model/version-export';
import {useWorkspace} from './context';
import {DialogShell, downloadText} from './shared';
import {VersionList} from './VersionList';
import {SavedManuscriptPreview} from './SavedManuscriptPreview';
import {VersionExportPreview} from './VersionExportPreview';

/** An archive may have history without a current manuscript. Keep it readable
 * without silently promoting a historical version into the current manuscript. */
export function StoredManuscriptHistory({project}: {project: Project}) {
  const {update} = useWorkspace();
  const [comparisonSourceId, setComparisonSourceId] = useState<string | null>(null);
  const [forkPlan, setForkPlan] = useState<VersionForkPlan | null>(null);
  const [selectedId, setSelectedId] = useState(() => project.versions.at(-1)?.id ?? '');
  const [exportPlan, setExportPlan] = useState<VersionExportPlan | null>(null);
  const selected = project.versions.find(version => version.id === selectedId) ?? project.versions.at(-1);

  const comparisonSource = project.versions.find(version => version.id === comparisonSourceId);

  function download(format: 'txt' | 'md' | 'html', title?: string, chapterIds?: readonly string[]) {
    if (!exportPlan) return false;
    const file = renderVersionExport(project, exportPlan, format, title, chapterIds);
    if (!file) return false;
    try { downloadText(file.filename, file.text, format === 'html' ? 'text/html;charset=utf-8' : undefined); return true; } catch { return false; }
  }

  function fork(title: string, chapterIds?: readonly string[]) {
    if (!forkPlan) return false;
    let id: string | null = null;
    flushSync(() => update(state => { id = appendVersionFork(state, forkPlan, title, chapterIds); }));
    if (!id) return false;
    setForkPlan(null);
    return true;
  }

  return <section className="tw-manuscript" aria-label="仅历史存稿的文稿">
    <header className="tw-manuscript-header">
      <h2 className="text-headline-medium">历史存稿</h2>
      <Button variant="ghost" onClick={() => update(state => {
        const live = state.projects.find(item => item.id === project.id);
        if (live) {live.docOpen = false; live.docClosedByUser = true;}
      })}>收起文稿</Button>
    </header>
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
      <p className="text-body-2-regular text-text-secondary">当前稿没有章节，历史存稿已完整保留。可以逐章阅读、导出或从所选存稿新建独立作品，当前稿不会自动填入旧稿。</p>
      {selected && <>
        <div className="tw-manuscript-version-layout shrink-0">
          <VersionList versions={project.versions} selectedId={selected.id} onSelect={setSelectedId}/>
          <div className="tw-manuscript-version-preview">
            <div className="tw-manuscript-version-preview-header"><h3 className="wrap-anywhere text-headline-medium">{selected.label}</h3></div>
            <div key={selected.id} className="tw-manuscript-version-body"><SavedManuscriptPreview version={selected}/></div>
          </div>
        </div>
        <Button variant="secondary" onClick={() => setComparisonSourceId(selected.id)}>对比所选存稿</Button>
        <Button variant="secondary" disabled={!selected.chapters.length}
          onClick={() => setExportPlan(prepareVersionExport(project, selected.id))}>导出所选存稿</Button>
        <Button variant="secondary" disabled={!selected.chapters.length}
          onClick={() => setForkPlan(prepareVersionFork(project, selected.id))}>以此存稿新建作品</Button>
      </>}
    </div>
    <DialogShell title="历史存稿对比" open={comparisonSourceId !== null} onClose={() => setComparisonSourceId(null)}>
      {comparisonSource ? <SavedVersionComparison source={comparisonSource} project={project}/>
        : <p role="alert">所选来源存稿已移除，请关闭后重新选择。</p>}
    </DialogShell>
    <DialogShell title="从存稿新建作品" open={Boolean(forkPlan)} onClose={() => setForkPlan(null)}>
      {forkPlan && <VersionForkPreview plan={forkPlan} blocked={!canApplyVersionFork(project, forkPlan)}
        onConfirm={fork} onCancel={() => setForkPlan(null)}/>}
    </DialogShell>
    <DialogShell title="导出所选存稿" open={Boolean(exportPlan)} onClose={() => setExportPlan(null)}>
      {exportPlan && <VersionExportPreview key={exportPlan.version.id} plan={exportPlan}
        blocked={!canExportVersion(project, exportPlan)} onDownload={download} onCancel={() => setExportPlan(null)}/>}
    </DialogShell>
  </section>;
}
