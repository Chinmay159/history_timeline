interface HeaderProps {
  onLogoClick?: () => void;
}

export function Header({ onLogoClick }: HeaderProps) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <div
          className="brand"
          onClick={onLogoClick}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === "Enter" && onLogoClick?.()}
        >
          <span className="brand-mark" aria-hidden="true">
            ⧗
          </span>
          <div>
            <h1>Parallel History</h1>
            <p className="tagline">
              See what was happening across the world at the same moment
            </p>
          </div>
        </div>
      </div>
    </header>
  );
}
