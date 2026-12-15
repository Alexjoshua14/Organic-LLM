const marks = {
  arc: (
    <>
      <path d="M12.5 12A6 6 0 1 1 8 2c2.1 0 3.8.9 4.9 2.5L3 10" />
      <circle cx="13.5" cy="8.5" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  fold: <path d="M2 6.5 5 3h9l-4 5H6l-4 5h9l3-3.5" />,
  rise: (
    <>
      <path d="M2 12C8 12 4 4 10 4M6 14c5 0 3-7 8-7" />
      <circle cx="13" cy="2.5" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
};

export const DEFAULT_ERGON_MARK: keyof typeof marks = "arc";

export function ErgonMark({
  className,
  variant = DEFAULT_ERGON_MARK,
}: {
  className: string;
  variant?: keyof typeof marks;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.75"
      viewBox="0 0 16 16"
    >
      {marks[variant]}
    </svg>
  );
}
