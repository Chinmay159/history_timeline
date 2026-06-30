import { useState } from 'react'
import type { FormEvent } from 'react'
import { EXAMPLES } from '../utils'

interface SearchSectionProps {
  onCompare: (country1: string, country2: string) => void
  isLoading: boolean
}

export function SearchSection({ onCompare, isLoading }: SearchSectionProps) {
  const [country1, setCountry1] = useState('')
  const [country2, setCountry2] = useState('')

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    onCompare(country1, country2)
  }

  function handleExample(a: string, b: string) {
    setCountry1(a)
    setCountry2(b)
    onCompare(a, b)
  }

  return (
    <section className="search-section">
      <div className="search-card">
        <h2>Compare two civilizations</h2>
        <p className="search-desc">
          Enter any historical entity — empire, dynasty, country, or civilization
          — and explore how their histories overlap on a shared timeline.
        </p>

        <form className="compare-form" onSubmit={handleSubmit}>
          <div className="input-row">
            <div className="input-group">
              <label htmlFor="country-1">First civilization</label>
              <input
                type="text"
                id="country-1"
                name="country_1"
                placeholder="e.g. Roman Empire"
                required
                autoComplete="off"
                value={country1}
                onChange={(e) => setCountry1(e.target.value)}
              />
            </div>

            <div className="vs-badge" aria-hidden="true">
              vs
            </div>

            <div className="input-group">
              <label htmlFor="country-2">Second civilization</label>
              <input
                type="text"
                id="country-2"
                name="country_2"
                placeholder="e.g. Han Dynasty"
                required
                autoComplete="off"
                value={country2}
                onChange={(e) => setCountry2(e.target.value)}
              />
            </div>
          </div>

          <button type="submit" className="btn-primary" disabled={isLoading}>
            <span className="btn-text">Generate Timeline</span>
            <span className="btn-icon" aria-hidden="true">
              →
            </span>
          </button>
        </form>

        <div className="examples">
          <span className="examples-label">Try an example:</span>
          {EXAMPLES.map(({ a, b, label }) => (
            <button
              key={label}
              type="button"
              className="example-chip"
              onClick={() => handleExample(a, b)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
