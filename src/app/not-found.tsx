import type { Metadata } from "next";
import Link from "next/link";
import { ArgusMark } from "@/components/icons";
import { LinkButton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Page not found — Argus" };

const COFFEE = "#7a4a26";
const COFFEE_LIGHT = "#a26a3c";

/** "4 0 4" where the 0 is a knocked-over mug, its coffee running into a puddle. */
function SpilledCoffee() {
  return (
    <svg viewBox="0 0 560 300" className="w-full max-w-[560px] text-fg" role="img" aria-label="404: a spilled cup of coffee">
      <style>{`
        @keyframes argus-steam { 0% { opacity: 0; transform: translateY(6px); } 40% { opacity: .55; } 100% { opacity: 0; transform: translateY(-18px); } }
        @keyframes argus-drip { 0%, 60% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(30px); opacity: 0; } }
        .argus-steam { animation: argus-steam 3.2s ease-in-out infinite; }
        .argus-steam-2 { animation-delay: 1.1s; }
        .argus-steam-3 { animation-delay: 2.1s; }
        .argus-drip { animation: argus-drip 2.4s ease-in infinite; }
        @media (prefers-reduced-motion: reduce) { .argus-steam, .argus-drip { animation: none; } }
      `}</style>

      {/* puddle */}
      <path
        d="M196 236c18-14 64-12 96-8 40 5 62-6 104-4 46 2 92 10 104 24 10 12-14 22-52 24-34 2-58-6-92-2-40 5-70 14-112 8-42-6-70-26-48-42z"
        fill={COFFEE}
      />
      <path d="M262 238c22-4 50-2 70 1" stroke={COFFEE_LIGHT} strokeWidth="5" strokeLinecap="round" fill="none" opacity=".7" />
      <path d="M392 236c18 0 36 3 48 7" stroke={COFFEE_LIGHT} strokeWidth="4" strokeLinecap="round" fill="none" opacity=".6" />
      <circle cx="176" cy="252" r="5" fill={COFFEE} />
      <circle cx="160" cy="244" r="3" fill={COFFEE} />
      <circle cx="530" cy="262" r="4" fill={COFFEE} />

      {/* the two 4s */}
      <text x="20" y="214" fontSize="190" fontWeight="700" fill="currentColor" letterSpacing="-6">4</text>
      <text x="418" y="214" fontSize="190" fontWeight="700" fill="currentColor" letterSpacing="-6">4</text>

      {/* the mug on its side: its open mouth is the 0 */}
      <g transform="rotate(-14 272 150)">
        <path d="M206 104h96v100h-96a16 16 0 0 1-16-16v-68a16 16 0 0 1 16-16z" fill="hsl(var(--surface))" stroke="currentColor" strokeWidth="8" />
        <path d="M232 104v-22a14 14 0 0 1 14-14h20a14 14 0 0 1 14 14v22" fill="none" stroke="currentColor" strokeWidth="8" />
        <ellipse cx="302" cy="154" rx="30" ry="50" fill={COFFEE} stroke="currentColor" strokeWidth="8" />
        <ellipse cx="300" cy="150" rx="14" ry="28" fill={COFFEE_LIGHT} opacity=".45" />
      </g>

      {/* the pour, from the mug down to the puddle */}
      <path d="M318 196c10 14 4 26 14 36 6 6 18 6 24 4" stroke={COFFEE} strokeWidth="14" strokeLinecap="round" fill="none" />
      <circle className="argus-drip" cx="352" cy="212" r="5" fill={COFFEE} />

      {/* steam */}
      <g stroke="currentColor" strokeWidth="4" strokeLinecap="round" fill="none" opacity=".35">
        <path className="argus-steam" d="M300 226c-6-8 6-14 0-22" />
        <path className="argus-steam argus-steam-2" d="M340 222c-6-8 6-14 0-22" />
        <path className="argus-steam argus-steam-3" d="M380 226c-6-8 6-14 0-22" />
      </g>
    </svg>
  );
}

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col bg-bg text-fg" data-testid="not-found">
      <header className="px-8 py-6">
        <Link href="/dashboard" className="inline-flex items-center gap-2 text-[17px] font-semibold tracking-tight">
          <ArgusMark className="h-6 w-6 text-fg" />
          argus
        </Link>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center px-6 pb-24 text-center">
        <SpilledCoffee />
        <h1 className="mt-8 text-[30px] font-semibold tracking-tight">Page not found</h1>
        <p className="mt-2 max-w-md text-[15px] text-fg-muted">
          We knocked the coffee over and this page went with it. It doesn&apos;t exist, or it was moved or deleted.
        </p>
        <LinkButton href="/dashboard" variant="solid" size="lg" className="mt-7" data-testid="not-found-home">
          Go to the Dashboard
        </LinkButton>
      </div>
    </main>
  );
}
