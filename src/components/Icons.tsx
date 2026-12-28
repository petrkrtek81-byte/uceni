import React from "react";

/** Zelená fajfka „hotovo“ – jediná podoba dokončeného stavu v celé aplikaci. */
export const DoneCheck: React.FC<{ size?: number; className?: string }> = ({
  size = 18,
  className = "",
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={`done-check ${className}`}
    role="img"
    aria-label="Hotovo"
  >
    <path
      d="M4.5 12.8 9.6 18 19.5 6.5"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
