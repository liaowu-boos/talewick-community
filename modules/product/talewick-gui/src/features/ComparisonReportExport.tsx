import {useState} from 'react';
import {Button} from '@/components/base/buttons/button';
import {downloadText} from '@/features/shared';
import {renderComparisonReport, type ComparisonReportInput} from '@/model/comparison-report';

type Props = {
  input: ComparisonReportInput;
  onDownload?: (filename: string, text: string) => void;
};

type PreparedReport = {
  filename: string;
  text: string;
  beforeLabel: string;
  afterLabel: string;
  versionLabel: string;
  versionDate: string;
};

export function ComparisonReportExport({input, onDownload = downloadText}: Props) {
  const [prepared, setPrepared] = useState<PreparedReport | null>(null);
  const [error, setError] = useState('');

  function prepare() {
    setPrepared(null);
    setError('');
    try {
      const report = renderComparisonReport(input);
      if (!report) {
        setError('未能准备对比报告，请检查比较来源后重试。');
        return;
      }
      setPrepared({
        ...report,
        beforeLabel: input.beforeLabel ?? '历史版本',
        afterLabel: input.afterLabel ?? '当前稿件',
        versionLabel: input.previous.label,
        versionDate: input.previous.date,
      });
    } catch {
      setError('未能准备对比报告，请重试。');
    }
  }

  function download() {
    if (!prepared) return;
    setError('');
    try {
      onDownload(prepared.filename, prepared.text);
    } catch {
      setError('未能下载 HTML 报告，请重试。');
    }
  }

  return <div className="flex min-w-0 flex-col gap-3">
    <Button type="button" variant="secondary" className="self-start" onClick={prepare}>导出对比报告</Button>
    {prepared && <section aria-label="对比报告导出预览"
      className="flex min-w-0 flex-col gap-3 rounded-3xl border border-border-button-default p-4">
      <h3 className="text-headline-medium">对比报告导出预览</h3>
      <p className="wrap-anywhere text-body-2-medium">从{prepared.beforeLabel}到{prepared.afterLabel}</p>
      <p className="wrap-anywhere text-body-2-regular text-text-secondary">{prepared.beforeLabel}来源「{prepared.versionLabel}」{prepared.versionDate && ` · ${prepared.versionDate}`}</p>
      <p className="text-body-2-regular text-text-secondary">报告包含本次比较的全部变化章节及其两侧完整原文，不会仅导出筛选结果，也不受长章展开状态影响。未变化章节的正文不包含在报告中。</p>
      <p className="text-body-2-regular text-text-secondary">报告包含正文，请私密保存。文字与结构差异不代表评阅通过或文学改善。</p>
      <p className="wrap-anywhere text-caption-1-regular text-text-secondary">文件名 {prepared.filename}</p>
      {error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={download}>下载 HTML报告</Button>
        <Button type="button" variant="secondary" onClick={() => {
          setPrepared(null);
          setError('');
        }}>取消报告导出</Button>
      </div>
    </section>}
    {!prepared && error && <p role="alert" className="text-body-2-regular text-text-error-primary">{error}</p>}
  </div>;
}
