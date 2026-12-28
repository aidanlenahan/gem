import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConfirmDialog } from '../../components/Dialog'
import EmptyState from '../../components/EmptyState'
import Spinner from '../../components/Spinner'
import { useDeletePoll, useGroupPolls, useRemoveVote, useVote } from '../../hooks/usePolls'
import { useToast } from '../../hooks/useToast'

export default function PollsTab({ groupId }: { groupId: string }) {
  const navigate = useNavigate()
  const toast = useToast()
  const { data, isLoading } = useGroupPolls(groupId)
  const polls = data?.polls ?? []
  const deletePoll = useDeletePoll(groupId)
  const castVote = useVote(groupId)
  const removeVote = useRemoveVote(groupId)
  const [confirmDeletePollId, setConfirmDeletePollId] = useState<string | null>(null)
  const [expandedPollIds, setExpandedPollIds] = useState<Set<string>>(new Set())

  const toggleExpand = (id: string) => {
    setExpandedPollIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wide">Polls</h3>
        <button
          onClick={() => navigate(`/groups/${groupId}/polls/new`)}
          className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-xl text-sm font-semibold transition-colors"
        >
          + Create Poll
        </button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-8"><Spinner className="text-indigo-400" /></div>
      ) : polls.length === 0 ? (
        <EmptyState
          icon={
            <svg xmlns="http://www.w3.org/2000/svg" className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
            </svg>
          }
          title="No polls yet"
          description="Create a poll to help the group decide on a time, place, or option."
        />
      ) : (
        <div className="space-y-3">
          {polls.map((poll) => {
            const isExpanded = expandedPollIds.has(poll.id)
            const canManage = poll.isCreator || poll.isAdmin
            const totalVoters = poll.options.length > 0
              ? Math.max(...poll.options.map((o) => o.votes.yes + o.votes.no + o.votes.maybe))
              : 0

            return (
              <div key={poll.id} className="bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden">
                {/* Poll header */}
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => toggleExpand(poll.id)}
                  className="w-full text-left px-4 py-4 flex items-start gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-white font-medium leading-snug">{poll.question}</p>
                    <p className="text-xs text-gray-500 mt-1">
                      {poll.createdBy ? `by ${poll.createdBy.name}` : 'Deleted user'} ·{' '}
                      {new Date(poll.createdAt).toLocaleDateString()} ·{' '}
                      {poll.options.length} option{poll.options.length !== 1 ? 's' : ''}
                      {totalVoters > 0 && ` · ${totalVoters} response${totalVoters !== 1 ? 's' : ''}`}
                    </p>
                  </div>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className={`h-4 w-4 text-gray-500 shrink-0 mt-0.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {/* Options (expanded) */}
                {isExpanded && (
                  <div className="border-t border-gray-800 px-4 pb-4 pt-3 space-y-3">
                    {poll.options.map((opt) => {
                      const my = opt.votes.myAnswer
                      const total = opt.votes.yes + opt.votes.no + opt.votes.maybe

                      const handleVoteClick = (answer: 'yes' | 'no' | 'maybe') => {
                        if (my === answer) {
                          removeVote.mutate({ pollId: poll.id, optionId: opt.id }, { onError: () => toast.error('Failed to remove vote') })
                        } else {
                          castVote.mutate({ pollId: poll.id, optionId: opt.id, answer }, { onError: () => toast.error('Failed to save vote') })
                        }
                      }

                      return (
                        <div key={opt.id} className="bg-gray-800/50 rounded-xl p-3 space-y-2">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-white">{opt.title}</p>
                            {opt.dateTime && (
                              <p className="text-xs text-indigo-400 mt-0.5">
                                {new Date(opt.dateTime).toLocaleString(undefined, {
                                  weekday: 'short', month: 'short', day: 'numeric',
                                  hour: 'numeric', minute: '2-digit',
                                })}
                              </p>
                            )}
                            {opt.location && (
                              <p className="text-xs text-gray-500 mt-0.5">📍 {opt.location}</p>
                            )}
                            {opt.description && (
                              <p className="text-xs text-gray-400 mt-0.5">{opt.description}</p>
                            )}
                          </div>

                          {/* Vote buttons */}
                          <div className="flex items-center gap-2 flex-wrap">
                            {(['yes', 'no', 'maybe'] as const).map((answer) => {
                              const count = opt.votes[answer]
                              const isActive = my === answer
                              const colors: Record<string, string> = {
                                yes: isActive ? 'bg-green-700 border-green-600 text-green-100' : 'bg-gray-900 border-gray-700 text-gray-400 hover:border-green-700 hover:text-green-400',
                                no: isActive ? 'bg-red-900 border-red-700 text-red-100' : 'bg-gray-900 border-gray-700 text-gray-400 hover:border-red-700 hover:text-red-400',
                                maybe: isActive ? 'bg-yellow-800 border-yellow-600 text-yellow-100' : 'bg-gray-900 border-gray-700 text-gray-400 hover:border-yellow-600 hover:text-yellow-400',
                              }
                              const labels: Record<string, string> = { yes: '✓ Yes', no: '✗ No', maybe: '? Maybe' }
                              return (
                                <button
                                  key={answer}
                                  type="button"
                                  onClick={() => handleVoteClick(answer)}
                                  className={`flex items-center gap-1.5 px-3 min-h-11 rounded-lg border text-sm font-medium transition-colors ${colors[answer]}`}
                                >
                                  {labels[answer]}
                                  {count > 0 && (
                                    <span className={`font-bold ${isActive ? 'opacity-100' : 'opacity-70'}`}>{count}</span>
                                  )}
                                </button>
                              )
                            })}
                            {total > 0 && (
                              <span className="text-xs text-gray-600 ml-auto">{total} vote{total !== 1 ? 's' : ''}</span>
                            )}
                          </div>
                        </div>
                      )
                    })}

                    {/* Poll actions */}
                    {canManage && (
                      <div className="flex items-center gap-3 pt-1 border-t border-gray-800">
                        <button
                          type="button"
                          onClick={() => navigate(`/groups/${groupId}/polls/new`, { state: { poll } })}
                          className="min-h-11 px-2 text-sm text-indigo-400 hover:text-indigo-300 transition-colors"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePollId(poll.id)}
                          className="min-h-11 px-2 text-sm text-red-500 hover:text-red-400 transition-colors"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {confirmDeletePollId && (
        <ConfirmDialog
          title="Delete poll?"
          body="All votes will be lost. This can't be undone."
          confirmLabel="Delete"
          onClose={() => setConfirmDeletePollId(null)}
          onConfirm={() => { deletePoll.mutate(confirmDeletePollId, { onSuccess: () => toast.success('Poll deleted'), onError: () => toast.error('Failed to delete poll') }); setConfirmDeletePollId(null) }}
        />
      )}
    </div>
  )
}
