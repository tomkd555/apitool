import { useDocument } from '@/lib/document-state'

/** The file the form writes, as read-only text that scrolls inside the pane. */
export function YamlPane() {
  const { content } = useDocument()
  return (
    <pre
      tabIndex={0}
      role="region"
      aria-label="YAML"
      className="min-h-full w-max min-w-full rounded-md font-mono text-base leading-relaxed whitespace-pre outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {content}
    </pre>
  )
}
