interface HeaderProps {
  onLogoClick?: () => void;
}

export function Header({ onLogoClick }: HeaderProps) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <div className="brand">
          <button
            type="button"
            className="brand-mark"
            onClick={onLogoClick}
            aria-label="Go to home"
          >
            ⧗
          </button>
          <button
            type="button"
            className="brand-copy"
            onClick={onLogoClick}
            aria-label="Go to home"
          >
            <h1>Parallel History</h1>
            <p className="tagline">
              See what was happening across the world at the same moment
            </p>
          </button>
        </div>
      </div>
    </header>
  );
}
