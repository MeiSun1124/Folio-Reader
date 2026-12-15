import React from 'react'
import { safeMarkup } from '../services/content'
import type { Section } from '../model'
export const FlowPage = React.memo(function FlowPage({ section }: { section: Section }) {
  return (
    <article className="prose">
      {section.blocks.map((b) => {
        const Tag = (/^h[1-6]$/.test(b.tag) ? b.tag : b.tag === 'pre' ? 'pre' : 'div') as 'div'
        return (
          <Tag
            key={b.id}
            data-block={b.id}
            data-cfi={b.cfi}
            data-cfi-runs={b.cfiRuns ? JSON.stringify(b.cfiRuns) : undefined}
            className={'readingBlock ' + (b.tag === 'li' ? 'bullet' : '')}
            {...(b.html !== undefined
              ? { dangerouslySetInnerHTML: { __html: safeMarkup(b.html) } }
              : { children: b.text })}
          />
        )
      })}
    </article>
  )
})
