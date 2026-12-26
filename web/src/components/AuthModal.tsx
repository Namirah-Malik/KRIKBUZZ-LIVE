import { useEffect } from 'react'
import { useAuth } from '../context/AuthContext'
import { AuthPanel } from './AuthPanel'

interface AuthModalProps {
  isOpen: boolean
  onClose: () => void
}

export function AuthModal({ isOpen, onClose }: AuthModalProps) {
  const { user } = useAuth()

  useEffect(() => {
    if (isOpen && user) {
      onClose()
    }
  }, [isOpen, user, onClose])

  if (!isOpen) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sign in or sign up"
      data-testid="auth-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px] transition-opacity duration-200"
    >
      <div className="animate-modal-in relative w-full max-w-md">
        <button
          type="button"
          aria-label="Close modal"
          onClick={onClose}
          className="absolute right-3 top-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full text-lg font-semibold text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-900"
        >
          ×
        </button>
        <AuthPanel />
      </div>
    </div>
  )
}
