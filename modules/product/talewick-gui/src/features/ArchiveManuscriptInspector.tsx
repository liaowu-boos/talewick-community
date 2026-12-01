import {useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {Select, SelectItem} from '@/components/base/select/select';
import type {ManuscriptArchive} from '@/model/manuscript-archive';
import type {Version} from '@/model/types';
import {SavedManuscriptPreview} from './SavedManuscriptPreview';
import {VersionComparison} from './VersionComparison';
import './archive-manuscript-inspector.css';

type Props = {
  archive: ManuscriptArchive;
  onBack: () => void;
};

export function ArchiveManuscriptInspector({archive, onBack}: Props) {
  const {manuscript} = archive;
  const [selectedKey, setSelectedKey] = useState(() => {
    if (manuscript.chapters.length > 0) return 'current';
    const firstReadable = manuscript.versions.findIndex(version => version.chapters.length > 0);
    return firstReadable >= 0 ? `version:${firstReadable}` : 'current';
  });
  const [comparing, setComparing] = useState(false);
  const current: Version = {
    id: 'archive-current',
    label: '当前稿',
    date: archive.createdAt,
    title: manuscript.title,
    chapters: manuscript.chapters,
  };
  const choices = [
    {key: 'current', label: '当前稿', version: current},
    ...manuscript.versions.map((version, index) => ({
      key: `version:${index}`, label: `存稿 ${index + 1} · ${version.label}`, version,
    })),
  ];
  const selected = choices.find(choice => choice.key === selectedKey) ?? choices[0];
  const canCompare = selected.key !== 'current' && manuscript.chapters.length > 0;

  return <section aria-label="备份稿件检视" className="tw-archive-inspector">
    <div className="flex shrink-0 flex-col gap-3">
      <Button type="button" variant="secondary" className="self-start" autoFocus onClick={onBack}>返回导入预览</Button>
      <Select aria-label="选择备份内稿件" selectedKey={selected.key} popoverIsNonModal={false}
        triggerClassName="w-full" onSelectionChange={key => {
          if (key === null || !choices.some(choice => choice.key === String(key))) return;
          setSelectedKey(String(key));
          setComparing(false);
        }}>
        {choices.map(choice => <SelectItem key={choice.key} id={choice.key} textValue={choice.label}>{choice.label}</SelectItem>)}
      </Select>
      <Button type="button" variant="secondary" className="self-start" disabled={!canCompare}
        onClick={() => setComparing(value => !value)}>{comparing ? '阅读全文' : '与包内当前稿对比'}</Button>
      {!canCompare && <p className="text-body-2-regular text-text-secondary">{manuscript.chapters.length === 0
        ? '包内当前稿暂无章节，无法与历史存稿对比。'
        : '当前正在阅读包内当前稿，请选择历史存稿进行对比。'}</p>}
    </div>
    <div key={`${selected.key}:${comparing ? 'compare' : 'read'}`}
      className="tw-manuscript-version-body tw-archive-inspector-body">
      {comparing && canCompare
        ? <VersionComparison
          previous={selected.version}
          current={manuscript.chapters}
          currentTitle={manuscript.title}
          compareTitles
          beforeLabel={`包内${selected.label}`}
          afterLabel="包内当前稿"
        />
        : <>
          {selected.version.title !== undefined && !selected.version.title.trim() &&
            <p className="mb-3 text-body-2-regular text-text-secondary">此稿件记录的书名为空白。</p>}
          <SavedManuscriptPreview key={selected.key} version={selected.version}/>
        </>}
    </div>
  </section>;
}
