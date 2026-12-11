import {useEffect, useMemo, useRef, useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Input} from '@/components/base/input/input';
import {Select, SelectItem} from '@/components/base/select/select';
import {DialogShell} from '@/features/shared';
import {SavedManuscriptPreview} from '@/features/SavedManuscriptPreview';
import {
  TEXT_MANUSCRIPT_MAX_BYTES, readTextManuscript, prepareTextManuscript, projectFromTextManuscript,
  type TextImportMode, type TextManuscriptSource,
} from '@/model/text-manuscript-import';
import type {Project} from '@/model/types';
import './archive-manuscript-inspector.css';

type Props = {open: boolean; onClose: () => void; onImport: (project: Project) => {ok: boolean; error?: string}};

export function TextManuscriptImportDialog(props: Props) {
  return props.open ? <TextImportSession {...props}/> : null;
}

function TextImportSession({onClose, onImport}: Props) {
  const [source, setSource] = useState<TextManuscriptSource | null>(null);
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<TextImportMode>('single');
  const [readingFile, setReadingFile] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const locked = useRef(false);
  const closed = useRef(false);
  const candidate = useRef<Project | null>(null);
  useEffect(() => {
    closed.current = false;
    return () => {request.current++; closed.current = true;};
  }, []);

  const prepared = useMemo(() => {
    if (!source || !title.trim()) return {plan: null, error: ''};
    try {return {plan: prepareTextManuscript(source, title, mode), error: ''};}
    catch (cause) {return {plan: null, error: cause instanceof Error ? cause.message : '未能准备正文预览，请检查文件和拆章方式。'};}
  }, [source, title, mode]);
  const plan = prepared.plan;
  const disabled = readingFile || !plan || saved;

  function invalidate() {
    candidate.current = null;
    setError('');
    setInspecting(false);
  }

  function close() {
    closed.current = true;
    request.current++;
    candidate.current = null;
    onClose();
  }

  async function choose(file: File | undefined) {
    if (locked.current || saved || closed.current) return;
    const token = ++request.current;
    invalidate();
    setSource(null);
    setTitle('');
    setMode('single');
    setReadingFile(false);
    if (!file) return;
    if (file.size > TEXT_MANUSCRIPT_MAX_BYTES) {
      setError('正文文件超过 2 MiB，请选择较小的 TXT 或 Markdown 文件。');
      return;
    }
    setReadingFile(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (closed.current || request.current !== token) return;
      const next = readTextManuscript(file.name, bytes);
      setSource(next);
      setTitle(next.suggestedTitle);
    } catch (cause) {
      if (!closed.current && request.current === token) setError(cause instanceof Error ? cause.message : '未能读取正文文件，请重新选择。');
    } finally {
      if (!closed.current && request.current === token) setReadingFile(false);
    }
  }

  function confirm() {
    if (disabled || !plan || locked.current || closed.current) return;
    locked.current = true;
    setError('');
    try {
      if (!candidate.current) candidate.current = projectFromTextManuscript(plan);
      const result = onImport(structuredClone(candidate.current));
      if (!result.ok) {
        setError(result.error || '未能保存新作品，请重试。');
        locked.current = false;
        return;
      }
      setSaved(true);
    } catch {
      setError('未能保存新作品，请重试。');
      locked.current = false;
    }
  }

  return <DialogShell title="导入正文作品" open onClose={close}
    className={inspecting ? 'tw-archive-inspection-dialog' : undefined}>
    {inspecting && plan ? <section aria-label="正文导入全文预览" className="tw-archive-inspector">
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => setInspecting(false)}>返回导入设置</Button>
        <Button type="button" variant="ghost" onClick={close}>取消导入</Button>
      </div>
      <div className="tw-manuscript-version-body tw-archive-inspector-body">
        <SavedManuscriptPreview version={{id:'text-import-preview',label:'待导入正文',date:'',title:plan.title,chapters:plan.chapters}}/>
      </div>
    </section> : <section aria-label="正文导入设置" className="flex min-w-0 flex-col gap-4">
      <p className="text-body-2-regular text-text-secondary">选择本机 UTF-8 TXT 或 Markdown 文件（不超过 2 MiB）。文件仅在本机读取，不发送到后台，不启动模型。Markdown 按原文显示，不渲染为网页。</p>
      <input ref={input} type="file" accept=".txt,.md" aria-label="选择正文文件" className="sr-only" disabled={saved}
        onChange={event => {const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void choose(file);}}/>
      <Button type="button" variant="secondary" className="self-start" disabled={saved} onClick={() => input.current?.click()}>选择正文文件</Button>
      {readingFile && <p role="status" className="text-body-2-regular">正在读取正文文件…</p>}
      {source && <div className="flex flex-col gap-1 text-body-2-regular">
        <p className="wrap-anywhere">文件：{source.fileName} · {source.byteLength} 字节 · UTF-8</p>
        <p className="text-text-secondary">{source.bomRemoved ? '已移除文件开头的 UTF-8 BOM；正文的换行、空格与字符保持原样。' : '正文的换行、空格与字符保持原样。'}</p>
      </div>}
      <Input label="新作品名称" value={title} isDisabled={!source || readingFile || saved}
        onChange={value => {if (saved || locked.current) return; invalidate(); setTitle(value);}}/>
      {source && !title.trim() && <p className="text-body-2-regular text-text-secondary">请填写非空的新作品名称。</p>}
      <Select aria-label="拆章方式" selectedKey={mode} isDisabled={readingFile || saved} popoverIsNonModal={false}
        onSelectionChange={key => {
          if (saved || locked.current || (key !== 'single' && key !== 'headings')) return;
          invalidate(); setMode(key);
        }}>
        <SelectItem id="single" textValue="整篇保留为一章">整篇保留为一章</SelectItem>
        <SelectItem id="headings" textValue="按标题拆章">按标题拆章</SelectItem>
      </Select>
      <p className="text-body-2-regular text-text-secondary">默认整篇保留为“正文”一章。按标题拆章识别独占行的“## 标题”或“第…章”标题，忽略 Markdown 代码围栏内的标题；标题行与标题前文字都保留在正文中，最多 300 章。</p>
      {plan && <div aria-label="正文导入摘要" className="flex flex-col gap-2">
        <p role="status" className="text-body-medium">预览共 {plan.chapters.length} 章</p>
        {mode === 'headings' && plan.chapters.length === 1 && plan.chapters[0].title === '正文' && !/^##[ \t]+正文(?:\r\n|\r|\n|$)/.test(plan.chapters[0].body) &&
          <p className="text-body-2-regular text-text-secondary">未识别到拆章标题（0 个），整篇保留为 1 章。</p>}
        <Button type="button" variant="secondary" className="self-start" disabled={disabled} onClick={() => setInspecting(true)}>阅读全文</Button>
      </div>}
      <p className="text-body-2-regular text-text-secondary">请阅读全文核对拆章与原文后确认。将创建独立作品，同名不会覆盖；名称只用于新作品。原作品及未保存编辑保持不变。</p>
      {(error || prepared.error) && <p role="alert" className="text-body-2-regular text-text-error-primary">{error || prepared.error}</p>}
      {saved && <p role="status" className="text-body-medium">已保存为独立作品，原作品不变。请返回创作记录打开新作品。</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" disabled={disabled} onClick={confirm}>确认导入为新作品</Button>
        <Button type="button" variant="secondary" onClick={close}>{saved ? '返回创作记录' : '取消导入'}</Button>
      </div>
    </section>}
  </DialogShell>;
}
