interface ErrorSectionProps {
  message: string
  onRetry: () => void
}

export function ErrorSection({ message, onRetry }: ErrorSectionProps) {
  return (
    <section className="error-section">
      <div className="error-card">
        <span className="error-icon" aria-hidden="true">
          !
        </span>
        <h2>Something went wrong</h2>
        <p id="error-message">{message}</p>
        <button type="button" className="btn-secondary" onClick={onRetry}>
          Try again
        </button>
      </div>
    </section>
  )
}
