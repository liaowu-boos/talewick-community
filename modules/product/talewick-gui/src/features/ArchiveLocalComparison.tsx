import {useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Select, SelectItem} from '@/components/base/select/select';
import {
  prepareArchiveLocalComparison,
  archiveLocalComparisonStatus,
  type ArchiveLocalComparisonPlan,
  type ComparisonSource,
} from '@/model/archive-local-comparison';
import type {ManuscriptArchive} from '@/model/manuscript-archive';
import type {Project, Version} from '@/model/types';
import {SavedManuscriptPreview} from './SavedManuscriptPreview';
import {VersionComparison} from './VersionComparison';
import './archive-manuscript-inspector.css';

type Props = {
  archive: ManuscriptArchive;
  projects: Project[];
  onBack: () => void;
};

function manuscriptChoices(versions: Version[]) {
  return [
    {key: 'current', label: '当前稿', source: {kind: 'current'} as ComparisonSource},
    ...versions.map((version, index) => ({
      key: `version:${version.id}`,
      label: `存稿 ${index + 1} · ${version.label}`,
      source: {kind: 'version', versionId: version.id} as ComparisonSource,
    })),
  ];
}

function SourceSummary({label, projectTitle, source, version, archiveSide = false}: {
  label: string;
  projectTitle: string;
  source: ComparisonSource;
  version: Version;
  archiveSide?: boolean;
}) {
  const dateText = source.kind === 'version' ? version.date : archiveSide ? `备份时间 ${version.date}` : '';
  return <section aria-label={label} className="flex min-w-0 flex-col gap-1 wrap-anywhere">
    <h4 className="text-body-medium">{label}</h4>
    <p className="text-body-2-regular">作品「{projectTitle}」</p>
    <p className="text-body-2-regular">{source.kind === 'current' ? '已保存当前稿' : `历史存稿「${version.label}」`}</p>
    <p className="text-body-2-regular">{version.title === undefined
      ? '此稿未记录书名。'
      : version.title.trim() ? `书名「${version.title}」` : '此稿书名为空白。'}</p>
    <p className="text-caption-1-regular text-text-secondary">{version.chapters.length} 章{dateText && ` · ${dateText}`}</p>
    {version.chapters.length === 0 && <p className="text-body-2-regular text-text-secondary">此稿暂无章节。</p>}
  </section>;
}

const staleMessages = {
  archive_changed: '备份已变化，请重新准备对比。',
  local_missing: '本机作品已不存在，请重新选择。',
  local_changed: '本机稿件已变化，请重新准备对比。',
};

export function ArchiveLocalComparison({archive, projects, onBack}: Props) {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [localKey, setLocalKey] = useState('current');
  const [archiveKey, setArchiveKey] = useState('current');
  const [plan, setPlan] = useState<ArchiveLocalComparisonPlan | null>(null);
  const [error, setError] = useState('');
  const project = projects.find(item => item.id === projectId);
  const localChoices = manuscriptChoices(project?.versions ?? []);
  const archiveChoices = manuscriptChoices(archive.manuscript.versions);
  const localChoice = project ? localChoices.find(choice => choice.key === localKey) : undefined;
  const archiveChoice = archiveChoices.find(choice => choice.key === archiveKey);

  function resetComparison() {
    setPlan(null);
    setError('');
  }

  function prepare() {
    resetComparison();
    if (!project || !localChoice || !archiveChoice) return;
    const next = prepareArchiveLocalComparison(archive, archiveChoice.source, project, localChoice.source);
    if (!next) {
      setError('所选稿件已变化或无法对比，请重新选择。');
      return;
    }
    setPlan(next);
  }

  return <section aria-label="备份与本机稿件对比" className="tw-archive-inspector">
    <div className="flex shrink-0 flex-wrap gap-2">
      <Button type="button" variant="secondary" autoFocus onClick={onBack}>返回导入预览</Button>
    </div>
    {plan ? <PreparedArchiveLocalComparison
      key={JSON.stringify([plan.projectId, plan.localSource, plan.archiveSource, plan.localSignature, plan.archiveSignature])}
      plan={plan} archive={archive} projects={projects} onReset={resetComparison}
    /> : <div className="tw-manuscript-version-body tw-archive-inspector-body">
      <div className="flex flex-col gap-4">
        <p className="text-body-2-regular text-text-secondary">只比较已保存稿件，未保存编辑不参与。对比不表示来源相同，也不评价哪版更好。不同作品的章节可能显示为新增或删除，请结合全文核对。</p>
        {projects.length === 0 && <p role="status" className="text-body-regular">本机暂无已保存作品，可返回导入预览创建独立作品。</p>}
        <div className="flex min-w-0 flex-col gap-2 text-body-2-medium">
          <span>本机作品</span>
          <Select aria-label="选择本机作品" selectedKey={project?.id ?? null} placeholder="请明确选择本机作品"
            isDisabled={projects.length === 0} popoverIsNonModal={false} triggerClassName="w-full"
            onSelectionChange={key => {
              resetComparison();
              setProjectId(key === null ? null : String(key));
              setLocalKey('current');
            }}>
            {projects.map((item, index) => <SelectItem key={item.id} id={item.id} textValue={`${index + 1}. ${item.title}`}>
              {index + 1}. {item.title}
            </SelectItem>)}
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-2 text-body-2-medium">
          <span>本机稿件</span>
          <Select aria-label="选择本机稿件" selectedKey={localChoice?.key ?? null}
            placeholder={project ? '请重新选择稿件' : '先选择本机作品'} isDisabled={!project}
            popoverIsNonModal={false} triggerClassName="w-full" onSelectionChange={key => {
              resetComparison();
              setLocalKey(key === null ? '' : String(key));
            }}>
            {localChoices.map(choice => <SelectItem key={choice.key} id={choice.key} textValue={choice.label}>{choice.label}</SelectItem>)}
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-2 text-body-2-medium">
          <span>备份稿件</span>
          <Select aria-label="选择备份稿件" selectedKey={archiveChoice?.key ?? null} placeholder="请重新选择稿件"
            popoverIsNonModal={false} triggerClassName="w-full" onSelectionChange={key => {
              resetComparison();
              setArchiveKey(key === null ? '' : String(key));
            }}>
            {archiveChoices.map(choice => <SelectItem key={choice.key} id={choice.key} textValue={choice.label}>{choice.label}</SelectItem>)}
          </Select>
        </div>
        <Button type="button" variant="secondary" className="self-start" disabled={!project || !localChoice || !archiveChoice}
          onClick={prepare}>准备对比</Button>
        {error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
      </div>
    </div>}
  </section>;
}

export function PreparedArchiveLocalComparison({plan, archive, projects, onReset}: {
  plan: ArchiveLocalComparisonPlan;
  archive: ManuscriptArchive;
  projects: readonly Project[];
  onReset: () => void;
}) {
  const [view, setView] = useState<'diff' | 'local' | 'archive'>('diff');
  const status = archiveLocalComparisonStatus(plan, archive, projects);

  if (status !== 'ready') return <div className="flex flex-col gap-3">
    <p role="alert" className="text-body-2-regular text-text-error-primary">{staleMessages[status]}</p>
    <Button type="button" variant="secondary" className="self-start" onClick={onReset}>重新选择对比来源</Button>
  </div>;

  return <div className="tw-archive-inspector flex-1">
    <div className="flex shrink-0 flex-wrap gap-2">
      <Button type="button" variant="secondary" onClick={onReset}>重新选择对比来源</Button>
      {view === 'diff'
        ? <>
          <Button type="button" variant="secondary" onClick={() => setView('local')}>阅读本机全文</Button>
          <Button type="button" variant="secondary" onClick={() => setView('archive')}>阅读备份全文</Button>
        </>
        : <Button type="button" variant="secondary" onClick={() => setView('diff')}>返回差异对比</Button>}
    </div>
    <div key={view} className="tw-manuscript-version-body tw-archive-inspector-body">
      {view === 'diff'
        ? <div className="flex flex-col gap-4">
          <p className="text-body-2-regular text-text-secondary">未保存编辑不参与对比。对比不表示来源相同或哪版更好，跨作品的新增、删除章节请结合全文核对。</p>
          <div className="grid gap-4 md:grid-cols-2">
            <SourceSummary label="本机所选稿" projectTitle={plan.localProjectTitle}
              source={plan.localSource} version={plan.before}/>
            <SourceSummary label="备份所选稿" projectTitle={plan.archiveTitle}
              source={plan.archiveSource} version={plan.after} archiveSide/>
          </div>
          <VersionComparison previous={plan.before} current={plan.after.chapters}
            currentTitle={plan.after.title} compareTitles beforeLabel="本机所选稿" afterLabel="备份所选稿"/>
        </div>
        : <>
          <div className="mb-4"><SourceSummary
            label={view === 'local' ? '本机所选稿' : '备份所选稿'}
            projectTitle={view === 'local' ? plan.localProjectTitle : plan.archiveTitle}
            source={view === 'local' ? plan.localSource : plan.archiveSource}
            version={view === 'local' ? plan.before : plan.after}
            archiveSide={view === 'archive'}
          /></div>
          <SavedManuscriptPreview key={view} version={view === 'local' ? plan.before : plan.after}/>
        </>}
    </div>
  </div>;
}
