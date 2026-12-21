/**
 * The Make My Home monogram: a gold roofline over a red house with a gold
 * doorway. Rendered as a white tile so it stays legible on the red header and
 * on the charcoal footer alike. Falls back to this mark when no uploaded logo
 * is configured.
 */
export function BrandGlyph({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`relative grid shrink-0 place-items-center overflow-hidden rounded-lg bg-white shadow-[inset_0_-3px_0_var(--color-accent)] ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-[64%] w-[64%]"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M4.9 10.6V20.7h5.2v-5.7h3.8v5.7h5.2V10.6"
          fill="var(--color-primary)"
        />
        <path
          d="M10.1 20.7v-5.7h3.8v5.7"
          fill="var(--color-accent)"
        />
        <path
          d="M2.7 10.9 12 2.9l9.3 8"
          stroke="var(--color-accent)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
