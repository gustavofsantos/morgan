import { useId } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

const remarkPlugins = [remarkGfm]

const components: Components = {
  h1: 'h2',
  a: ({ href, children, title }) => {
    if (href?.startsWith('#')) return <a href={href} title={title}>{children}</a>
    if (href && /^(https?:|mailto:)/i.test(href)) {
      return <a href={href} title={title} target="_blank" rel="noopener noreferrer">{children}</a>
    }
    return children
  },
  // Preserve the description without requesting remote resources from a reply.
  img: ({ alt }) => alt,
  table: ({ children }) => <div className="agent-markdown-table"><table>{children}</table></div>,
}

export function AssistantMarkdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const id = useId()
  return (
    <div className={streaming ? 'agent-markdown agent-streaming' : 'agent-markdown'}>
      <Markdown skipHtml components={components} remarkPlugins={remarkPlugins} remarkRehypeOptions={{ clobberPrefix: `reply-${id}-` }}>
        {text}
      </Markdown>
    </div>
  )
}
