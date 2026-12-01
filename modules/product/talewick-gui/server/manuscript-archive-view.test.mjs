import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root = process.env.TALEWICK_GUI || fileURLToPath(new URL('../', import.meta.url));
const component = process.env.MANUSCRIPT_ARCHIVE_COMPONENT || resolve(root, 'src/features/ManuscriptArchiveDialog.tsx');
const model = process.env.MANUSCRIPT_ARCHIVE_MODEL || resolve(root, 'src/model/manuscript-archive.ts');
const {build} = createRequire(resolve(root, 'package.json'))('esbuild');
const bundled = await build({
  stdin: {
    contents: `
      export {ManuscriptArchiveDialog} from ${JSON.stringify(component)};
      export {createProject} from './src/model/seed.ts';
      export {createElement} from 'react';
      export {renderToStaticMarkup} from 'react-dom/server';
    `,
    resolveDir: root, loader: 'tsx',
  },
  alias: {'@': resolve(root, 'src')}, nodePaths: [resolve(root, 'node_modules')],
  // Layout and focus are verified in Chrome; SSR only exercises rendered content.
  loader: {'.css': 'empty'},
  jsx: 'automatic', bundle: true, platform: 'node', format: 'esm', write: false,
  banner: {js: `import {createRequire} from 'node:module';const require=createRequire(${JSON.stringify(resolve(root, 'package.json'))});`},
  plugins: [{name: 'read-only-archive-ssr', setup(build) {
    build.onResolve({filter: /(?:^|\/)manuscript-archive$/}, () => ({path: model, namespace: 'archive-model'}));
    build.onLoad({filter: /.*/, namespace: 'archive-model'}, async args => ({
      contents: await readFile(args.path, 'utf8'), loader: 'ts', resolveDir: resolve(root, 'src/model'),
    }));
    build.onLoad({filter: /[/\\]features[/\\]shared\.tsx$/}, async args => {
      const source = await readFile(args.path, 'utf8');
      // React Aria portals intentionally render no modal body on the server.
      // Only make the overlay shell inline; archive state, handlers, copy,
      // buttons, file input, Select and model imports are actual production code.
      // This test does not validate portal/focus behavior or invoke async handlers.
      const shell = /export function DialogShell[\s\S]*?(?=export function EmptyState)/g;
      assert.equal([...source.matchAll(shell)].length, 1, 'one production DialogShell to inline for SSR');
      return {contents: source.replace(shell, `export function DialogShell({title, description, open, children, footer}: any) {
        return open ? <section aria-label={title}>{description && <p>{description}</p>}{children}{footer}</section> : null;
      }\n`), loader: 'tsx', resolveDir: resolve(root, 'src/features')};
    });
  }}],
});
const {ManuscriptArchiveDialog, createProject, createElement, renderToStaticMarkup} = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

function render(projects = [], open = true) {
  const before = structuredClone(projects);
  const html = renderToStaticMarkup(createElement(ManuscriptArchiveDialog, {
    open, projects, activeProjectId: projects[0]?.id ?? null,
    onClose: () => assert.fail('initial SSR must not close the dialog'),
    onImport: () => assert.fail('initial SSR must not persist or report a successful import'),
  }));
  assert.deepEqual(projects, before);
  return html;
}
function button(html, label) {
  const matches = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .filter(([, , content]) => content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() === label);
  assert.equal(matches.length, 1, `exactly one ${label} button`);
  return matches[0][1];
}
const disabled = /\sdisabled(?:=|\s|$)/;
function assertUnconfirmed(html) {
  assert.doesNotMatch(html, /已保存为独立作品|已校验文件结构和内容摘要|确认导入为新作品|下载稿件备份/);
}

test('an empty project list still offers import without claiming a prepared or saved archive', () => {
  const html = render();
  assert.ok(html.includes('暂无可导出的作品，可以在下方导入备份。'));
  assert.match(button(html, '准备备份'), disabled);
  assert.doesNotMatch(button(html, '选择稿件备份文件'), disabled);
  const input = [...html.matchAll(/<input\b([^>]*)>/g)].find(([, attributes]) => /type="file"/.test(attributes));
  assert.ok(input);
  assert.match(input[1], /aria-label="选择稿件备份文件"/);
  assert.doesNotMatch(input[1], disabled);
  assert.ok(html.includes('将创建独立作品，同名不会覆盖'));
  assert.ok(html.includes('当前作品会继续保持打开'));
  assertUnconfirmed(html);
});

test('scope copy distinguishes saved manuscripts from a full project and excludes private or unsaved state', () => {
  const project = createProject('', 'auto');
  project.title = '合成备份作品';
  project.chapters = [{id: 'c', title: '合成章', body: '正文哨兵不属于初始概要'}];
  project.draftInput = '未发送聊天哨兵';
  project.messages = [{role: 'user', text: '旧聊天哨兵'}];
  project.pendingEdits = [{id: 'edit', chapterId: 'c', before: '正文', after: '建议哨兵', reason: '合成', status: 'pending'}];
  const html = render([project]);
  for (const phrase of ['已保存的当前稿件和全部历史存稿', '未保存编辑', '聊天', '待审建议', '附件', '资料库', '任务', '模型回包', '设置', '密钥', '不是完整项目或服务器备份', '20 MiB']) {
    assert.ok(html.includes(phrase), phrase);
  }
  assert.doesNotMatch(button(html, '准备备份'), disabled);
  for (const marker of ['正文哨兵不属于初始概要', '未发送聊天哨兵', '旧聊天哨兵', '建议哨兵']) assert.ok(!html.includes(marker));
  assertUnconfirmed(html);
});

test('a closed archive dialog renders nothing and cannot trigger import', () => {
  assert.equal(render([], false), '');
});
