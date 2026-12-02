import type { ReactNode } from 'react';

type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'hr' }
  | { kind: 'code'; code: string }
  | { kind: 'table'; header: string[]; rows: string[][] };

const HEADING_RE = /^(#{1,4})\s+(.*)$/;
const HR_RE = /^---+$/;
const UL_RE = /^-\s+/;
const OL_RE = /^\d+\.\s+/;
const FENCE_RE = /^```/;

/** 渲染行内语法：**粗体** 与 `行内代码`（不使用 dangerouslySetInnerHTML） */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let last = 0;
  let seq = 0;
  let match: RegExpExecArray | null = re.exec(text);

  while (match) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    if (match[1] !== undefined) {
      nodes.push(<strong key={`${keyPrefix}-b-${seq}`}>{match[1]}</strong>);
    } else {
      nodes.push(
        <code key={`${keyPrefix}-c-${seq}`} className="md-inline-code">
          {match[2]}
        </code>,
      );
    }
    last = match.index + match[0].length;
    seq += 1;
    match = re.exec(text);
  }

  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/**
 * 按未转义的 | 切分表格行；后端已把单元格内的 | 转义为 \|，
 * 这里在切分时还原为普通字符。
 */
function splitRow(line: string): string[] {
  let source = line.trim();
  if (source.startsWith('|')) source = source.slice(1);
  if (source.endsWith('\\|')) {
    // 末尾是转义竖线，不能当作表格边界
  } else if (source.endsWith('|')) {
    source = source.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\' && source[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isSeparatorRow(line: string): boolean {
  if (!line.includes('|')) return false;
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell));
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index].trim();
  if (!line) return true;
  if (FENCE_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (line.startsWith('>')) return true;
  if (UL_RE.test(line)) return true;
  if (OL_RE.test(line)) return true;
  if (line.includes('|') && index + 1 < lines.length && isSeparatorRow(lines[index + 1])) {
    return true;
  }
  return false;
}

function parseMarkdown(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }

    // 代码块
    if (FENCE_RE.test(line)) {
      i += 1;
      const code: string[] = [];
      while (i < lines.length && !FENCE_RE.test(lines[i].trim())) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ kind: 'code', code: code.join('\n') });
      continue;
    }

    // 标题
    const heading = HEADING_RE.exec(line);
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: heading[1].length as 1 | 2 | 3 | 4,
        text: heading[2].trim(),
      });
      i += 1;
      continue;
    }

    // 分隔线
    if (HR_RE.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // 引用
    if (line.startsWith('>')) {
      const parts: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        parts.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'quote', text: parts.join(' ') });
      continue;
    }

    // 无序列表
    if (UL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && UL_RE.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(UL_RE, ''));
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: false, items });
      continue;
    }

    // 有序列表
    if (OL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && OL_RE.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(OL_RE, ''));
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: true, items });
      continue;
    }

    // 表格
    if (line.includes('|') && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const header = splitRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i].trim();
        if (!rowLine || !rowLine.includes('|')) break;
        const cells = splitRow(lines[i]);
        while (cells.length < header.length) cells.push('');
        rows.push(cells.slice(0, header.length));
        i += 1;
      }
      blocks.push({ kind: 'table', header, rows });
      continue;
    }

    // 段落：合并相邻非空行
    const parts: string[] = [];
    while (i < lines.length && !isBlockStart(lines, i)) {
      parts.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ kind: 'paragraph', text: parts.join(' ') });
  }

  return blocks;
}

function renderBlock(block: MarkdownBlock, index: number): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Tag = (`h${block.level}` as unknown) as 'h1' | 'h2' | 'h3' | 'h4';
      return (
        <Tag key={`h-${index}`} className={`md-h${block.level}`}>
          {renderInline(block.text, `h-${index}`)}
        </Tag>
      );
    }
    case 'paragraph':
      return <p key={`p-${index}`}>{renderInline(block.text, `p-${index}`)}</p>;
    case 'list': {
      const items = block.items.map((item, itemIndex) => (
        <li key={`li-${index}-${itemIndex}`}>{renderInline(item, `li-${index}-${itemIndex}`)}</li>
      ));
      return block.ordered ? (
        <ol key={`ol-${index}`} className="md-list">
          {items}
        </ol>
      ) : (
        <ul key={`ul-${index}`} className="md-list">
          {items}
        </ul>
      );
    }
    case 'quote':
      return (
        <blockquote key={`quote-${index}`} className="md-quote">
          {renderInline(block.text, `quote-${index}`)}
        </blockquote>
      );
    case 'hr':
      return <hr key={`hr-${index}`} className="md-hr" />;
    case 'code':
      return (
        <pre key={`code-${index}`} className="md-code">
          <code>{block.code}</code>
        </pre>
      );
    case 'table':
      return (
        <table key={`table-${index}`} className="md-table">
          <thead>
            <tr>
              {block.header.map((cell, cellIndex) => (
                <th key={`th-${index}-${cellIndex}`}>
                  {renderInline(cell, `th-${index}-${cellIndex}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={`tr-${index}-${rowIndex}`}>
                {row.map((cell, cellIndex) => (
                  <td key={`td-${index}-${rowIndex}-${cellIndex}`}>
                    {renderInline(cell, `td-${index}-${rowIndex}-${cellIndex}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    default:
      return null;
  }
}

export function MarkdownReport({
  markdown,
  className = '',
}: {
  markdown: string;
  className?: string;
}) {
  const blocks = parseMarkdown(markdown ?? '');
  return (
    <div className={`md-report${className ? ` ${className}` : ''}`}>
      {blocks.map((block, index) => renderBlock(block, index))}
    </div>
  );
}
