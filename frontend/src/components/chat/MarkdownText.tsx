import clsx from 'clsx'
import { Check, Copy, FileText, Link as LinkIcon } from 'lucide-react'
import type { Element } from 'hast'
import type { Parent, Root, Text } from 'mdast'
import { memo, type ComponentProps } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { visit } from 'unist-util-visit'
import { useCopy } from './useCopy'

/** router.py's `_format_source_citation` makes the model reproduce document/web
 * citations verbatim as literal `[source: ...]` bracket text in its markdown --
 * matches both `[source: filename.pdf, page 3]` and `[source: https://...]`.
 * This remark plugin (unist-util-visit is already a transitive dep of
 * react-markdown's remark/unified toolchain, so no new package.json entry)
 * rewrites matches in text nodes into `span` nodes carrying the citation value
 * as a hast data attribute, picked up by the `span` entry in MarkdownText's
 * `components` below and rendered as a pill instead of plain text. Streaming
 * text before the closing `]` arrives simply doesn't match yet -- same
 * tolerance as the rest of this file's markdown-mid-stream handling. */
const CITATION_RE = /\[source:\s*([^\]]+)\]/g

/** Browsing-style markers like `【1†L1-L4】` some models print even when no tool
 * ran -- they point at nothing, so they're dropped before parsing. */
const FAKE_CITATION_RE = /【[^】]*†[^】]*】/g
/** Some models wrap real citations in full-width brackets: `【source: url】`. */
const WIDE_CITATION_RE = /【\s*(source:[^】]+)】/g

function cleanCitations(text: string): string {
  return text
    .replace(FAKE_CITATION_RE, '')
    .replace(WIDE_CITATION_RE, '[$1]')
}

const OPEN_CITATION_RE = /\[source:[^\]]*$/

/** remark-gfm autolinks the bare URL inside `[source: https://...]`, splitting
 * the citation across text/link/text nodes -- turn it back into plain text and
 * re-merge, so remarkCitations still sees one `[source: ...]` string. */
function unlinkCitedUrls(parent: Parent) {
  const out: Parent['children'] = []
  for (let child of parent.children) {
    const prev = out[out.length - 1]
    if (
      child.type === 'link' &&
      prev?.type === 'text' &&
      OPEN_CITATION_RE.test(prev.value) &&
      child.children.length === 1 &&
      child.children[0].type === 'text'
    ) {
      child = child.children[0]
    }
    if (child.type === 'text' && prev?.type === 'text') prev.value += child.value
    else out.push(child)
  }
  parent.children = out
}

function remarkCitations() {
  return (tree: Root) => {
    visit(tree, 'paragraph', unlinkCitedUrls)
    visit(tree, 'tableCell', unlinkCitedUrls)
    visit(tree, 'text', (node: Text, index, parent: Parent | null | undefined) => {
      if (parent == null || index == null) return
      CITATION_RE.lastIndex = 0
      if (!CITATION_RE.test(node.value)) return
      CITATION_RE.lastIndex = 0

      const replacement: Array<Text | ReturnType<typeof citationNode>> = []
      let lastEnd = 0
      let match: RegExpExecArray | null
      while ((match = CITATION_RE.exec(node.value))) {
        if (match.index > lastEnd) {
          replacement.push({ type: 'text', value: node.value.slice(lastEnd, match.index) })
        }
        replacement.push(citationNode(match[1].trim()))
        lastEnd = match.index + match[0].length
      }
      if (lastEnd < node.value.length) {
        replacement.push({ type: 'text', value: node.value.slice(lastEnd) })
      }

      parent.children.splice(index, 1, ...replacement)
      return index + replacement.length
    })
  }
}

/** A mdast text node whose `data.hName`/`hProperties` tell mdast-util-to-hast
 * (react-markdown's mdast -> hast step) to emit a real `<span
 * data-citation-value="...">` element instead of plain text -- no custom hast
 * node type or rehype handler needed, just the standard hName/hProperties
 * escape hatch every remark plugin uses for this. */
function citationNode(value: string): Text {
  return {
    type: 'text',
    value,
    data: { hName: 'span', hProperties: { 'data-citation-value': value } },
  } as Text
}

function CitationPill({ value }: { value: string }) {
  const Icon = /^https?:\/\//.test(value) ? LinkIcon : FileText
  return (
    <span
      title={value}
      className="mx-0.5 inline-flex max-w-[240px] items-center gap-1 rounded-sm bg-input px-1.5 py-0.5 align-middle font-mono text-[0.8em] text-on-surface-mid"
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{value}</span>
    </span>
  )
}

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]'

/** Fenced block with a language label and a copy button. Text comes from the
 * hast node, not the rendered children, so copying works mid-stream too. */
function CodeBlock({ node, children }: ComponentProps<'pre'> & { node?: Element }) {
  const code = node?.children[0]
  const codeEl = code?.type === 'element' ? code : undefined
  const lang = /language-(\S+)/.exec(String(codeEl?.properties?.className ?? ''))?.[1]
  const text = (codeEl?.children ?? []).map((c) => (c.type === 'text' ? c.value : '')).join('')
  const { copied, copy } = useCopy(text.replace(/\n$/, ''))

  return (
    <div className="my-[0.75em] overflow-hidden rounded-sm border border-rail-border bg-canvas">
      <div className="flex min-h-8 items-center justify-between border-b border-rail-border px-3 font-body text-xs text-on-surface-mid">
        <span className="font-mono">{lang ?? ''}</span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={copied ? 'Code copied' : 'Copy code'}
          className={clsx(
            'my-1 inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 transition-colors duration-150 hover:text-on-surface',
            FOCUS_RING,
          )}
        >
          {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[13px] leading-relaxed">{children}</pre>
    </div>
  )
}

/** Manual Tailwind arbitrary-child-selectors instead of @tailwindcss/typography
 * -- one small, known set of markdown elements to style, not worth a whole
 * plugin for. Links reuse the same neutral mid/hover-high pair Sidebar's own
 * nav links use (no new colors). */
const MARKDOWN_CLASSNAME = clsx(
  // no whitespace-pre-wrap here (unlike the plain user-message bubble) --
  // markdown paragraphs already handle their own line flow, and forcing
  // pre-wrap would turn every soft line break in the source into a literal
  // hard break instead of the space CommonMark renders it as.
  'break-words font-body text-[15px] leading-[1.65] text-on-surface',
  '[&>:first-child]:mt-0 [&>:last-child]:mb-0',
  '[&_p]:my-[0.75em]',
  // more space above a heading than below, so it groups with what follows
  '[&_h1]:mb-[0.5em] [&_h1]:mt-[1.6em] [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:leading-snug',
  '[&_h2]:mb-[0.5em] [&_h2]:mt-[1.5em] [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:leading-snug',
  '[&_h3]:mb-[0.4em] [&_h3]:mt-[1.3em] [&_h3]:text-base [&_h3]:font-semibold',
  '[&_h4]:mb-[0.4em] [&_h4]:mt-[1.2em] [&_h4]:text-[15px] [&_h4]:font-semibold [&_h4]:text-on-surface-mid',
  '[&_ul]:my-[0.75em] [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-[0.75em] [&_ol]:list-decimal [&_ol]:pl-6',
  '[&_li]:my-1 [&_li>ul]:my-1 [&_li>ol]:my-1 [&_ul_ul]:list-[circle] [&_ul_ul_ul]:list-[square]',
  '[&_.contains-task-list]:list-none [&_.contains-task-list]:pl-1 [&_.task-list-item_input]:mr-2 [&_.task-list-item_input]:align-middle',
  '[&_strong]:font-semibold',
  '[&_a]:text-on-surface-mid [&_a]:underline [&_a]:underline-offset-2 [&_a]:transition-colors [&_a]:duration-150 hover:[&_a]:text-on-surface',
  '[&_blockquote]:my-[0.75em] [&_blockquote]:border-l-2 [&_blockquote]:border-on-surface-low [&_blockquote]:pl-4 [&_blockquote]:text-on-surface-mid',
  '[&_hr]:my-6 [&_hr]:border-rail-border',
  '[&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-sm',
  '[&_code]:rounded-sm [&_code]:bg-canvas [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em]',
  '[&_pre_code]:whitespace-pre [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[1em]',
  '[&_table]:w-full [&_table]:border-collapse [&_table]:text-sm',
  '[&_th]:border [&_th]:border-rail-border [&_th]:bg-rail-hover [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold',
  '[&_td]:border [&_td]:border-rail-border [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_tbody_tr:nth-child(even)]:bg-canvas/40',
)

// Module-level so every render hands ReactMarkdown the same plugin list and the same
// component types: a fresh object per render would make React remount every link,
// table and citation (losing a table's sideways scroll, focus and text selection).
const REMARK_PLUGINS = [remarkGfm, remarkCitations]
const COMPONENTS: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
  pre: CodeBlock,
  table: ({ node: _node, ...props }) => (
    <div className="my-[0.75em] overflow-x-auto">
      <table {...props} />
    </div>
  ),
  span: ({ node: _node, ...props }) => {
    const citationValue = (props as Record<string, unknown>)['data-citation-value']
    if (typeof citationValue === 'string') return <CitationPill value={citationValue} />
    return <span {...props} />
  },
}

/** `streaming` marks the block currently receiving deltas -- shows a blinking
 * cursor right after the text, gone the instant the block finishes (it's
 * removed from the DOM the moment `streaming` turns false, since the caller
 * stops rendering this component for that block at all).
 * Memoized: finished answers keep the same text, so a new delta elsewhere in the
 * chat doesn't re-parse them. */
export const MarkdownText = memo(function MarkdownText({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return (
    <div className={MARKDOWN_CLASSNAME}>
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
        {cleanCitations(text)}
      </ReactMarkdown>
      {streaming && (
        <span
          data-testid="stream-cursor"
          aria-hidden="true"
          className="inline-block h-4 w-[0.5ch] animate-pulse bg-on-surface align-text-bottom"
        />
      )}
    </div>
  )
})
