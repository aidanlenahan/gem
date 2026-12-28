import { useState } from 'react'
import { Link } from 'react-router-dom'
import { getArticle } from '../lib/helpArticles'
import Dialog, { DialogButton } from './Dialog'

interface HelpButtonProps {
  slug: string
  className?: string
}

export default function HelpButton({ slug, className = '' }: HelpButtonProps) {
  const [open, setOpen] = useState(false)
  const article = getArticle(slug)

  if (!article) return null

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label={`Help: ${article.title}`}
        className={`relative after:absolute after:-inset-3 inline-flex items-center justify-center w-5 h-5 rounded-full bg-gray-800 text-gray-500 hover:bg-gray-700 hover:text-gray-300 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${className}`}
      >
        ?
      </button>

      {open && (
        <Dialog size="md" label={article.title} onClose={() => setOpen(false)}>
          <h2 className="text-lg font-semibold text-gray-100">{article.title}</h2>
          <div className="text-sm text-gray-400 leading-relaxed space-y-1">{article.body}</div>
          <div className="flex items-center justify-between">
            <Link to={`/help/${slug}`} onClick={() => setOpen(false)} className="py-3 text-sm text-indigo-400 hover:text-indigo-300">
              Open full guide →
            </Link>
            <DialogButton onClick={() => setOpen(false)}>Got it</DialogButton>
          </div>
        </Dialog>
      )}
    </>
  )
}
