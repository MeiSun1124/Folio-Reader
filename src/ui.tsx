import React from 'react'
import { X } from 'lucide-react'
export function IconButton({
  label,
  children,
  onClick,
  active = false,
  disabled = false,
}: {
  label: string
  children: React.ReactNode
  onClick: () => void
  active?: boolean
  disabled?: boolean
}) {
  return (
    <button
      className={'iconButton ' + (active ? 'active' : '')}
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string
  children: React.ReactNode
  close: () => void
}) {
  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="modal" role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <IconButton label="关闭" onClick={close}>
            <X />
          </IconButton>
        </header>
        {children}
      </section>
    </div>
  )
}
export const errText = (e: unknown) =>
  String(e instanceof Error ? e.message : e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  )
export const api = window.folio
export const stamp = (n: number) =>
  n ? new Date(n).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' }) : '尚未阅读'
