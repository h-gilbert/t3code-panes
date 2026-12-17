import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { useMediaQuery } from "~/hooks/useMediaQuery";

export const CLAUDE_SPINNER_WORDS = [
  "Accomplishing",
  "Actioning",
  "Actualizing",
  "Architecting",
  "Baking",
  "Beaming",
  "Beboppin'",
  "Befuddling",
  "Billowing",
  "Blanching",
  "Bloviating",
  "Boogieing",
  "Boondoggling",
  "Booping",
  "Bootstrapping",
  "Brewing",
  "Bunning",
  "Burrowing",
  "Calculating",
  "Canoodling",
  "Caramelizing",
  "Cascading",
  "Catapulting",
  "Cerebrating",
  "Channeling",
  "Channelling",
  "Choreographing",
  "Churning",
  "Clauding",
  "Coalescing",
  "Cogitating",
  "Combobulating",
  "Composing",
  "Computing",
  "Concocting",
  "Considering",
  "Contemplating",
  "Cooking",
  "Crafting",
  "Creating",
  "Crunching",
  "Crystallizing",
  "Cultivating",
  "Deciphering",
  "Deliberating",
  "Determining",
  "Dilly-dallying",
  "Discombobulating",
  "Doing",
  "Doodling",
  "Drizzling",
  "Ebbing",
  "Effecting",
  "Elucidating",
  "Embellishing",
  "Enchanting",
  "Envisioning",
  "Evaporating",
  "Fermenting",
  "Fiddle-faddling",
  "Finagling",
  "Flambéing",
  "Flibbertigibbeting",
  "Flowing",
  "Flummoxing",
  "Fluttering",
  "Forging",
  "Forming",
  "Frolicking",
  "Frosting",
  "Gallivanting",
  "Galloping",
  "Garnishing",
  "Generating",
  "Germinating",
  "Gesticulating",
  "Gitifying",
  "Grooving",
  "Gusting",
  "Harmonizing",
  "Hashing",
  "Hatching",
  "Herding",
  "Honking",
  "Hullaballooing",
  "Hyperspacing",
  "Ideating",
  "Imagining",
  "Improvising",
  "Incubating",
  "Inferring",
  "Infusing",
  "Ionizing",
  "Jitterbugging",
  "Julienning",
  "Kneading",
  "Leavening",
  "Levitating",
  "Lollygagging",
  "Manifesting",
  "Marinating",
  "Meandering",
  "Metamorphosing",
  "Misting",
  "Moonwalking",
  "Moseying",
  "Mulling",
  "Musing",
  "Mustering",
  "Nebulizing",
  "Nesting",
  "Newspapering",
  "Noodling",
  "Nucleating",
  "Orbiting",
  "Orchestrating",
  "Osmosing",
  "Perambulating",
  "Percolating",
  "Perusing",
  "Philosophising",
  "Photosynthesizing",
  "Pollinating",
  "Pondering",
  "Pontificating",
  "Pouncing",
  "Precipitating",
  "Prestidigitating",
  "Processing",
  "Proofing",
  "Propagating",
  "Puttering",
  "Puzzling",
  "Quantumizing",
  "Razzle-dazzling",
  "Razzmatazzing",
  "Recombobulating",
  "Reticulating",
  "Roosting",
  "Ruminating",
  "Sautéing",
  "Scampering",
  "Schlepping",
  "Scurrying",
  "Seasoning",
  "Shenaniganing",
  "Shimmying",
  "Simmering",
  "Skedaddling",
  "Sketching",
  "Slithering",
  "Smooshing",
  "Sock-hopping",
  "Spelunking",
  "Spinning",
  "Sprouting",
  "Stewing",
  "Sublimating",
  "Swirling",
  "Swooping",
  "Symbioting",
  "Synthesizing",
  "Tempering",
  "Thinking",
  "Thundering",
  "Tinkering",
  "Tomfoolering",
  "Topsy-turvying",
  "Transfiguring",
  "Transmuting",
  "Twisting",
  "Undulating",
  "Unfurling",
  "Unravelling",
  "Vibing",
  "Waddling",
  "Wandering",
  "Warping",
  "Whatchamacalliting",
  "Whirlpooling",
  "Whirring",
  "Whisking",
  "Wibbling",
  "Working",
  "Wrangling",
  "Zesting",
  "Zigzagging",
] as const;

function hashStartedAt(startedAt: string): number {
  let hash = 0;
  for (const character of startedAt) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return hash;
}

const FALLBACK_SPINNER_WORD = "Working";

export function formatComposerWorkingWord(startedAt: string): string {
  const startedAtMs = Date.parse(startedAt);
  if (!Number.isFinite(startedAtMs)) return FALLBACK_SPINNER_WORD;

  return (
    CLAUDE_SPINNER_WORDS[hashStartedAt(startedAt) % CLAUDE_SPINNER_WORDS.length] ??
    FALLBACK_SPINNER_WORD
  );
}

export function formatComposerWorkingDuration(startedAt: string, nowMs: number): string {
  const startedAtMs = Date.parse(startedAt);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) return "0s";

  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1_000));
  if (elapsedSeconds < 60) return `${elapsedSeconds}s`;

  const hours = Math.floor(elapsedSeconds / 3_600);
  const minutes = Math.floor((elapsedSeconds % 3_600) / 60);
  const seconds = elapsedSeconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function WorkingDetails({ startedAt }: { startedAt: string }) {
  const gt = useGT();
  const durationRef = useRef<HTMLSpanElement>(null);
  const [nowMs] = useState(() => Date.now());
  const initialWord = formatComposerWorkingWord(startedAt);
  const initialDuration = formatComposerWorkingDuration(startedAt, nowMs);
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const word = reduceMotion ? gt`Working` : initialWord;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Update the working duration DOM from the wall clock and release its timer on unmount.
  useEffect(() => {
    const updateText = () => {
      const now = Date.now();
      if (durationRef.current) {
        durationRef.current.textContent = formatComposerWorkingDuration(startedAt, now);
      }
    };
    updateText();
    const id = window.setInterval(updateText, 1_000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  return (
    <>
      <span aria-hidden className="px-0.5 whitespace-pre">
        {word}
      </span>
      <span aria-hidden className="text-muted-foreground/45">
        ·
      </span>
      <span ref={durationRef} className="font-mono tabular-nums">
        {initialDuration}
      </span>
    </>
  );
}

export function ComposerWorkingStatus({ startedAt }: { startedAt: string }) {
  const gt = useGT();
  return (
    <div
      role="status"
      aria-label={gt`Thread is working`}
      data-composer-working-status="true"
      className="mx-auto mb-1.5 flex min-h-5 w-full max-w-3xl items-center gap-1.5 px-1 text-xs text-secondary-label"
    >
      <WorkingDetails startedAt={startedAt} />
    </div>
  );
}
