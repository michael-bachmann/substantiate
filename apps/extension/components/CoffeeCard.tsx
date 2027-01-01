import type { ReactNode } from "react";
import { CoffeeIcon, LINKS } from "@substantiate/ui";

interface CoffeeCardProps {
  /** Supporting line under the heading. */
  sub: ReactNode;
  /** When provided, renders a top-right × (the Done-view instance). */
  onDismiss?: () => void;
  /** Fired when the Ko-fi link is clicked (used to retire the Done-view ask). */
  onCoffeeClick?: () => void;
}

/** Donation ask, shared by the Help overlay and the Done view. */
export function CoffeeCard({ sub, onDismiss, onCoffeeClick }: CoffeeCardProps) {
  return (
    <div className="relative rounded-[13px] border border-dashed border-dash bg-paper2 p-[15px]">
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="absolute top-[9px] right-[11px] cursor-pointer px-1 text-[18px] leading-none text-ink3 transition hover:text-ink"
        >
          &times;
        </button>
      )}
      <div className="font-serif text-[21px] leading-[1.1]">Enjoying substantiate?</div>
      <div className="mt-[5px] text-[12.5px] leading-[1.5] text-ink2">{sub}</div>
      {/* One-off espresso-dark button (not terracotta) — a local styled
          anchor rather than a speculative shared Button variant. */}
      <a
        href={LINKS.buymeacoffee}
        target="_blank"
        rel="noopener"
        onClick={onCoffeeClick}
        className="mt-[13px] box-border flex w-full items-center justify-center gap-[9px] rounded-button bg-espresso px-3 py-3 text-[13.5px] font-bold text-paper2 no-underline transition hover:bg-[#1f1b16]"
      >
        <CoffeeIcon size={16} />
        Buy me a coffee &middot; $3
      </a>
    </div>
  );
}
