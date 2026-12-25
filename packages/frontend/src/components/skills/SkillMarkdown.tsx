import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import 'highlight.js/styles/github-dark-dimmed.css';

const REHYPE_PLUGINS = [rehypeHighlight];
// GitHub-flavoured markdown: tables, task lists, strikethrough, autolinks.
const REMARK_PLUGINS = [remarkGfm];
// Never load remote images automatically; render their alt text instead.
const MARKDOWN_COMPONENTS = {
  img({ alt }: { alt?: string }) {
    return alt ? <span>[{alt}]</span> : null;
  },
};
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

/** A skill file, either rendered (without frontmatter) or as source. */
export function SkillMarkdown({
  content,
  raw,
  large = false,
}: {
  content: string;
  raw: boolean;
  large?: boolean;
}) {
  if (raw) {
    return (
      <pre className="font-mono text-xs bg-surface-2 border border-border p-4 rounded-md overflow-x-auto whitespace-pre-wrap text-fg">
        {content}
      </pre>
    );
  }
  return (
    <article className={large ? 'md-surface md-surface--lg' : 'md-surface'}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {content.replace(FRONTMATTER_RE, '').trimStart()}
      </ReactMarkdown>
    </article>
  );
}
