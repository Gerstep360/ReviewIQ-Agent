import { useEffect, useState } from 'react'

interface MarkdownMessageProps {
  text: string
  animate?: boolean
}

function renderInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={idx}>{part.slice(1, -1)}</code>
    }
    return <span key={idx}>{part}</span>
  })
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false
  return /^[\s|:-]+$/.test(trimmed)
}

/**
 * Renderiza Markdown (títulos #, ##, ###, tablas |...|, listas -/1., negritas, cursivas y código)
 * como elementos visuales HTML sin mostrar sintaxis ASCII cruda, con efecto de escritura
 * rápida tipo ChatGPT cuando `animate` es true.
 */
export function MarkdownMessage({ text, animate = false }: MarkdownMessageProps) {
  const [visibleLen, setVisibleLen] = useState(animate ? 0 : text.length)

  useEffect(() => {
    if (!animate) {
      setVisibleLen(text.length)
      return
    }
    setVisibleLen(0)
    let current = 0
    const total = text.length
    const step = Math.max(18, Math.ceil(total / 48))

    const timer = window.setInterval(() => {
      current = Math.min(total, current + step)
      setVisibleLen(current)
      if (current >= total) {
        window.clearInterval(timer)
      }
    }, 18)

    return () => window.clearInterval(timer)
  }, [text, animate])

  const displayed = animate ? text.slice(0, visibleLen) : text
  const isTyping = animate && visibleLen < text.length
  const lines = displayed.split('\n')

  const blocks: React.ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const rawLine = lines[i]
    const trimmed = rawLine.trim()

    if (!trimmed) {
      i++
      continue
    }

    // Regla horizontal
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="md-hr" />)
      i++
      continue
    }

    // Encabezados (#, ##, ###, ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const content = headingMatch[2]
      if (level === 1) {
        blocks.push(
          <h2 key={`h-${i}`} className="md-h1">
            {renderInline(content)}
          </h2>,
        )
      } else if (level === 2) {
        blocks.push(
          <h3 key={`h-${i}`} className="md-h2">
            {renderInline(content)}
          </h3>,
        )
      } else {
        blocks.push(
          <h4 key={`h-${i}`} className="md-h3">
            {renderInline(content)}
          </h4>,
        )
      }
      i++
      continue
    }

    // Tablas Markdown (| col | col |)
    if (trimmed.startsWith('|') && trimmed.includes('|', 1)) {
      const tableLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim())
        i++
      }

      if (tableLines.length >= 2 && isTableSeparator(tableLines[1])) {
        const headers = parseTableRow(tableLines[0])
        const bodyRows = tableLines.slice(2).filter((l) => !isTableSeparator(l))
        blocks.push(
          <div key={`tbl-${i}`} className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  {headers.map((h, idx) => (
                    <th key={idx}>{renderInline(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((rowLine, rIdx) => {
                  const cells = parseTableRow(rowLine)
                  return (
                    <tr key={rIdx}>
                      {headers.map((_, cIdx) => (
                        <td key={cIdx}>{renderInline(cells[cIdx] ?? '')}</td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>,
        )
        continue
      }
      // Si aún está streameando la primera fila de la tabla, mostrar filas parciales limpiamente
      const partialHeaders = parseTableRow(tableLines[0])
      blocks.push(
        <div key={`tbl-p-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {partialHeaders.map((h, idx) => (
                  <th key={idx}>{renderInline(h)}</th>
                ))}
              </tr>
            </thead>
          </table>
        </div>,
      )
      continue
    }

    // Listas con viñetas (- o *)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''))
        i++
      }
      blocks.push(
        <ul key={`ul-${i}`} className="md-ul">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      )
      continue
    }

    // Listas numeradas (1. )
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''))
        i++
      }
      blocks.push(
        <ol key={`ol-${i}`} className="md-ol">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      )
      continue
    }

    // Citas (> )
    if (trimmed.startsWith('>')) {
      const quoteText = trimmed.replace(/^>\s*/, '')
      blocks.push(
        <blockquote key={`q-${i}`} className="md-quote">
          {renderInline(quoteText)}
        </blockquote>,
      )
      i++
      continue
    }

    // Párrafo normal
    blocks.push(
      <p key={`p-${i}`} className="agent-paragraph">
        {renderInline(trimmed)}
      </p>,
    )
    i++
  }

  return (
    <div className="md-root">
      {blocks}
      {isTyping && <span className="md-cursor" aria-hidden="true" />}
    </div>
  )
}
