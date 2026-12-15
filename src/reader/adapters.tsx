import React from 'react'
import type { Anchor, Book, Section } from '../model'
import { api } from '../ui'
import { capture, resolveAnchor } from './anchors'
import { contextFor } from '../services/prompts'
import { FlowPage } from './FlowPage'
import { PdfPage } from './PdfPage'
import type { Navigation } from './Viewport'
type PageProps = { id: string; index: number; section: Section; zoom: number; ready: () => void }
interface ReaderAdapter {
  render: (view: PageProps) => React.ReactNode
  section: (id: string, index: number) => Promise<Section>
  search: (id: string, query: string) => ReturnType<typeof search>
  capture: typeof capture
  resolve: typeof resolveAnchor
  context: typeof contextFor
  navigate: (navigation: Navigation, anchor: Anchor) => void
}
const search = (id: string, query: string) => api.call('search', { id, query })
const common = {
  section: (id: string, index: number) => api.call('section', { id, index }),
  search,
  capture,
  resolve: resolveAnchor,
  context: contextFor,
  navigate: (nav: Navigation, a: Anchor) => nav.go(a.section, a.start, a.a),
}
const reflow: ReaderAdapter = { ...common, render: ({ section }) => <FlowPage section={section} /> }
const fixed: ReaderAdapter = { ...common, render: (p) => <PdfPage {...p} /> }
export const adapterFor = (book: Pick<Book, 'fixed'>) => (book.fixed ? fixed : reflow)
