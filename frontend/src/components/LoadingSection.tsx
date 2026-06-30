interface LoadingSectionProps {
  message: string
}

export function LoadingSection({ message }: LoadingSectionProps) {
  return (
    <section className="loading-section">
      <div className="loading-card">
        <div className="loading-spinner" aria-hidden="true" />
        <h2>Building your timeline</h2>
        <p>{message}</p>
        <p className="loading-hint">
          This may take a minute — we&apos;re gathering events for both civilizations.
        </p>
      </div>
    </section>
  )
}
