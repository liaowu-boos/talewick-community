import {useEffect, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Select, SelectItem} from '@/components/base/select/select';
import {DialogShell, downloadText} from '@/features/shared';
import {
  MANUSCRIPT_ARCHIVE_MAX_BYTES,
  createManuscriptArchive,
  parseManuscriptArchive,
  projectFromManuscriptArchive,
  type ManuscriptArchive,
} from '@/model/manuscript-archive';
import type {Project} from '@/model/types';
import {ArchiveManuscriptInspector} from './ArchiveManuscriptInspector';
import {ArchiveLocalComparison} from './ArchiveLocalComparison';

type Props = {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  activeProjectId: string | null;
  onImport: (project: Project) => {ok: boolean; error?: string};
};

function manuscriptSignature(project: Project) {
  return JSON.stringify({title: project.title, chapters: project.chapters, versions: project.versions});
}

function archiveFilename(title: string) {
  const safe = Array.from(title.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_').trim()).slice(0, 50).join('').replace(/[. ]+$/g, '');
  return `稿件备份-${safe || '未命名作品'}.talewick.json`;
}

function ArchiveSummary({archive}: {archive: ManuscriptArchive}) {
  return <div className="flex flex-col gap-2">
    <p className="wrap-anywhere text-body-medium">《{archive.manuscript.title}》</p>
    <p className="text-body-2-regular text-text-secondary">当前章节共 {archive.manuscript.chapters.length} 章，历史存稿共 {archive.manuscript.versions.length} 份。</p>
    <p className="text-body-2-regular text-text-secondary">备份时间 {archive.createdAt}</p>
    <details>
      <summary className="cursor-pointer text-body-2-medium">查看所含章节与存稿</summary>
      <div className="mt-3 flex flex-col gap-3">
        <h4 className="text-body-medium">当前章节</h4>
        {archive.manuscript.chapters.length > 0
          ? <ol className="list-decimal pl-6 text-body-2-regular">
            {archive.manuscript.chapters.map((chapter, index) => <li key={index} className="wrap-anywhere">{chapter.title || '未命名章节'}</li>)}
          </ol>
          : <p className="text-body-2-regular text-text-secondary">当前稿件暂无章节。</p>}
        <h4 className="text-body-medium">历史存稿</h4>
        {archive.manuscript.versions.length > 0
          ? <ol className="flex list-decimal flex-col gap-3 pl-6 text-body-2-regular">
            {archive.manuscript.versions.map((version, index) => <li key={index} className="wrap-anywhere">
              <p className="text-body-2-medium">{version.label}</p>
              <p>{version.title === undefined ? '存稿未记录书名' : version.title.trim() ? `书名「${version.title}」` : '存稿书名为空白'}</p>
              <p className="text-text-secondary">{version.chapters.length} 章 · {version.date}</p>
            </li>)}
          </ol>
          : <p className="text-body-2-regular text-text-secondary">暂无历史存稿。</p>}
      </div>
    </details>
    <details>
      <summary className="cursor-pointer text-body-2-medium">校验信息</summary>
      <p className="mt-3 wrap-anywhere text-caption-1-regular text-text-secondary">SHA-256 内容摘要 {archive.sha256}</p>
      <p className="mt-2 text-body-2-regular text-text-secondary">摘要用于检查内容完整性，不能证明文件来源身份。</p>
    </details>
  </div>;
}

export function ManuscriptArchiveDialog(props: Props) {
  // A new session on every open also resets file inputs and completed imports.
  return props.open ? <ArchiveSession {...props}/> : null;
}

function ArchiveSession({onClose, projects, activeProjectId, onImport}: Props) {
  const [selectedId, setSelectedId] = useState(() =>
    projects.find(project => project.id === activeProjectId)?.id ?? projects[0]?.id ?? '');
  const [prepared, setPrepared] = useState<{archive: ManuscriptArchive; signature: string; projectId: string} | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [exportError, setExportError] = useState('');
  const [importPreview, setImportPreview] = useState<ManuscriptArchive | null>(null);
  const [importView, setImportView] = useState<'preview' | 'inspect' | 'local-compare'>('preview');
  const [reading, setReading] = useState(false);
  const [importError, setImportError] = useState('');
  const [imported, setImported] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const inspectButton = useRef<HTMLButtonElement>(null);
  const localCompareButton = useRef<HTMLButtonElement>(null);
  const exportRequest = useRef(0);
  const importRequest = useRef(0);
  const importLocked = useRef(false);
  const importProject = useRef<Project | null>(null);
  const latestProjects = useRef(projects);
  latestProjects.current = projects;
  const selected = projects.find(project => project.id === selectedId);
  const sourceChanged = prepared !== null && (!selected || prepared.projectId !== selected.id
    || prepared.signature !== manuscriptSignature(selected));

  useEffect(() => () => {
    exportRequest.current++;
    importRequest.current++;
  }, []);

  function close() {
    exportRequest.current++;
    importRequest.current++;
    setImportView('preview');
    onClose();
  }

  function selectProject(id: string) {
    exportRequest.current++;
    setSelectedId(id);
    setPrepared(null);
    setPreparing(false);
    setExportError('');
  }

  async function prepare() {
    if (!selected) return;
    const request = ++exportRequest.current;
    setPrepared(null);
    setExportError('');
    setPreparing(true);
    try {
      const snapshot = structuredClone(selected);
      const signature = manuscriptSignature(snapshot);
      const archive = await createManuscriptArchive(snapshot);
      if (request !== exportRequest.current) return;
      const current = latestProjects.current.find(project => project.id === snapshot.id);
      if (!current || manuscriptSignature(current) !== signature) {
        setExportError('来源稿件已变化，请重新准备备份。');
        return;
      }
      setPrepared({archive, signature, projectId: snapshot.id});
    } catch (error) {
      if (request === exportRequest.current) setExportError(error instanceof Error ? error.message : '无法准备备份，请重试。');
    } finally {
      if (request === exportRequest.current) setPreparing(false);
    }
  }

  function download() {
    if (!prepared) return;
    const current = latestProjects.current.find(project => project.id === prepared.projectId);
    if (!current || manuscriptSignature(current) !== prepared.signature) {
      setExportError('来源稿件已变化，请重新准备备份。');
      return;
    }
    try {
      const text = JSON.stringify(prepared.archive);
      if (new Blob([text]).size > MANUSCRIPT_ARCHIVE_MAX_BYTES) {
        setExportError('备份文件超过 20 MiB，无法下载为可导入的稿件备份。');
        return;
      }
      downloadText(archiveFilename(prepared.archive.manuscript.title), text);
      setExportError('');
    } catch {
      setExportError('未能下载备份，请重试。');
    }
  }

  function clearImport() {
    importRequest.current++;
    importLocked.current = false;
    importProject.current = null;
    setImportPreview(null);
    setImportView('preview');
    setImportError('');
    setImported(false);
    setReading(false);
    if (fileInput.current) fileInput.current.value = '';
  }

  async function readFile(file: File) {
    clearImport();
    const request = importRequest.current;
    if (file.size > MANUSCRIPT_ARCHIVE_MAX_BYTES) {
      setImportError('文件超过 20 MiB，请选择较小的稿件备份文件。');
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      if (request !== importRequest.current) return;
      const archive = await parseManuscriptArchive(text);
      if (request === importRequest.current) setImportPreview(archive);
    } catch (error) {
      if (request === importRequest.current) setImportError(error instanceof Error ? error.message : '无法读取或校验此备份，请重新选择文件。');
    } finally {
      if (request === importRequest.current) setReading(false);
    }
  }

  function confirmImport() {
    if (!importPreview || reading || importLocked.current) return;
    importLocked.current = true;
    setImportError('');
    try {
      // Retain the new project ID across persistence retries.
      importProject.current ??= projectFromManuscriptArchive(importPreview);
      const result = onImport(structuredClone(importProject.current));
      if (!result.ok) {
        importLocked.current = false;
        setImportError(result.error || '保存新作品失败，请重试。');
        return;
      }
      setImported(true);
    } catch {
      importLocked.current = false;
      setImportError('保存新作品失败，请重试。');
    }
  }

  return <DialogShell title="稿件备份与导入" open onClose={close}
    className={importView !== 'preview' && importPreview ? 'tw-archive-inspection-dialog' : undefined}
    footer={<Button type="button" variant="secondary" onClick={close}>关闭</Button>}>
    {importView === 'local-compare' && importPreview ? <ArchiveLocalComparison archive={importPreview} projects={projects} onBack={() => {
      setImportView('preview');
      requestAnimationFrame(() => localCompareButton.current?.focus());
    }}/> : importView === 'inspect' && importPreview ? <ArchiveManuscriptInspector archive={importPreview} onBack={() => {
      setImportView('preview');
      requestAnimationFrame(() => inspectButton.current?.focus());
    }}/> : <div className="flex flex-col gap-6">
      <p className="text-body-2-regular text-text-secondary">此备份包仅包含已保存的当前稿件和全部历史存稿。未保存编辑、聊天、待审建议、附件、资料库、任务、模型回包、设置和密钥均不包含。它用于保存稿件，不是完整项目或服务器备份。</p>
      <section aria-label="导出稿件备份" className="flex flex-col gap-3">
        <h3 className="text-title-3-medium">导出稿件备份</h3>
        {projects.length > 0 ? <Select aria-label="选择备份作品" selectedKey={selected?.id ?? null} popoverIsNonModal={false}
          placeholder="请选择作品" onSelectionChange={key => { if (key !== null) selectProject(String(key)); }}>
          {projects.map((project, index) => <SelectItem key={project.id} id={project.id} textValue={project.title}>
            {index + 1}. {project.title}
          </SelectItem>)}
        </Select> : <p className="text-body-2-regular text-text-secondary">暂无可导出的作品，可以在下方导入备份。</p>}
        <Button type="button" variant="secondary" disabled={!selected || preparing} onClick={() => void prepare()}>准备备份</Button>
        {preparing && <p role="status">正在准备备份…</p>}
        {prepared && <><ArchiveSummary archive={prepared.archive}/>
          <Button type="button" disabled={sourceChanged || preparing} onClick={download}>下载稿件备份</Button>
        </>}
        {sourceChanged && <p role="alert" className="text-body-2-regular text-text-error-primary">来源稿件已变化，请重新准备备份。</p>}
        {exportError && <p role="alert" className="text-body-2-regular text-text-error-primary">{exportError}</p>}
      </section>
      <section aria-label="导入稿件备份" className="flex flex-col gap-3 border-t border-separator-border pt-6">
        <h3 className="text-title-3-medium">导入稿件备份</h3>
        <p className="text-body-2-regular text-text-secondary">选择不超过 20 MiB 的 .talewick.json 文件。将创建独立作品，同名不会覆盖。导入后可在作品列表中打开，当前作品会继续保持打开。</p>
        <input ref={fileInput} type="file" accept=".talewick.json,.json,application/json" className="sr-only"
          tabIndex={-1} aria-label="选择稿件备份文件" onClick={clearImport} onChange={event => {
            const file = event.currentTarget.files?.[0];
            if (file) void readFile(file);
            else clearImport();
          }}/>
        <Button type="button" variant="secondary" onClick={() => fileInput.current?.click()}>选择稿件备份文件</Button>
        {reading && <p role="status">正在读取并校验备份…</p>}
        {importPreview && <><ArchiveSummary archive={importPreview}/>
          <p className="text-body-2-regular text-text-secondary">文件校验通过，可以确认导入。</p>
          <Button ref={inspectButton} type="button" variant="secondary" onClick={() => setImportView('inspect')}>阅读全文与版本对比</Button>
          <Button ref={localCompareButton} type="button" variant="secondary" onClick={() => setImportView('local-compare')}>与本机稿件对比</Button>
          <Button type="button" disabled={imported || reading} onClick={confirmImport}>确认导入为新作品</Button>
        </>}
        {importError && <p role="alert" className="text-body-2-regular text-text-error-primary">{importError}</p>}
        {imported && <p role="status" className="text-body-medium">已保存为独立作品，可在作品列表中打开。</p>}
        {(reading || importPreview || importError) && <Button type="button" variant="ghost" onClick={clearImport}>{imported ? '完成本次导入' : '取消导入'}</Button>}
      </section>
    </div>}
  </DialogShell>;
}
