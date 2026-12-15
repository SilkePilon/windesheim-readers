import { useId } from "react";

/** A small decorative flag (20×14, rounded) for the language toggles. */
export function Flag({ locale }: { locale: "nl" | "en" }) {
  const clip = useId();
  return (
    <span aria-hidden className="inline-block h-3.5 w-5 shrink-0 overflow-hidden rounded-[4px] shadow-[0_0_0_1px_rgb(0_0_0/0.08)]">
      {locale === "nl" ? (
        <svg viewBox="0 0 9 6" preserveAspectRatio="none" className="block size-full">
          <path fill="#ae1c28" d="M0 0h9v2H0z" />
          <path fill="#fff" d="M0 2h9v2H0z" />
          <path fill="#21468b" d="M0 4h9v2H0z" />
        </svg>
      ) : (
        <svg viewBox="0 0 60 30" preserveAspectRatio="xMidYMid slice" className="block size-full">
          <clipPath id={clip}>
            <path d="M30 15h30v15zv15H0zH0V0zV0h30z" />
          </clipPath>
          <path fill="#012169" d="M0 0h60v30H0z" />
          <path stroke="#fff" strokeWidth="6" d="m0 0 60 30m0-30L0 30" />
          <path stroke="#c8102e" strokeWidth="4" clipPath={`url(#${clip})`} d="m0 0 60 30m0-30L0 30" />
          <path stroke="#fff" strokeWidth="10" d="M30 0v30M0 15h60" />
          <path stroke="#c8102e" strokeWidth="6" d="M30 0v30M0 15h60" />
        </svg>
      )}
    </span>
  );
}
