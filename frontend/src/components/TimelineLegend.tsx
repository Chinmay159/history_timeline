import { CATEGORY_LABELS } from '../utils'

export function TimelineLegend() {
  return (
    <div className="timeline-legend">
      <span className="legend-title">Categories</span>
      <div className="legend-items">
        {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
          <span key={key} className="legend-item">
            <span className={`legend-swatch cat-${key}`} />
            {label}
          </span>
        ))}
      </div>
    </div>
  )
}
