// The DOTA EDGE mark: three slanted bars that read as an E, the middle one in the accent colour.
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <path d="M10.2 5h19l-2 6h-19z" fill="currentColor" />
      <path d="M7.5 13h14.7l-2 6H5.5z" fill="var(--acc)" />
      <path d="M4.8 21h21.7l-2 6H2.8z" fill="currentColor" />
    </svg>
  );
}
