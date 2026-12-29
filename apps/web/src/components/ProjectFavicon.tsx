import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  getProjectFaviconResourceKey,
  isProjectFaviconFallbackUrl,
} from "@t3tools/shared/projectFavicon";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { ProjectIconOverride, ProjectIconColor } from "@t3tools/contracts/project";
import { FolderCodeIcon, ListTreeIcon } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { createElement, lazy, Suspense, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { projectFaviconCache } from "../assets/projectFaviconCache";
import { projectFaviconUrlAtom, refreshProjectFaviconUrl } from "../state/assets";
import { selectProjectIcon, type ProjectIconName } from "../projectIconModel";
import { projectIconColorClassName } from "../projectIconColors";
import { ProjectMonogram } from "./ProjectMonogram";
import { observeIntersection } from "~/lib/observeIntersection";
import { cn } from "~/lib/utils";
import { BotIcon } from "lucide-react";
import { BookOpenIcon } from "lucide-react";
import { BracesIcon } from "lucide-react";
import { CircuitBoardIcon } from "lucide-react";
import { CloudCogIcon } from "lucide-react";
import { Code2Icon } from "lucide-react";
import { DatabaseIcon } from "lucide-react";
import { FlaskConicalIcon } from "lucide-react";
import { Gamepad2Icon } from "lucide-react";
import { Globe2Icon } from "lucide-react";
import { ImageIcon } from "lucide-react";
import { Layers3Icon } from "lucide-react";
import { MonitorIcon } from "lucide-react";
import { MusicIcon } from "lucide-react";
import { PackageIcon } from "lucide-react";
import { ServerIcon } from "lucide-react";
import { ShieldCheckIcon } from "lucide-react";
import { ShoppingBagIcon } from "lucide-react";
import { SmartphoneIcon } from "lucide-react";
import { TerminalIcon } from "lucide-react";
import { VideoIcon } from "lucide-react";

// All lucide icons load as one chunk, only once a project uses a lucide override.
const LucideProjectIcon = lazy(() =>
  import("../lib/lucideIconByName").then(({ lucideIconByName }) => ({
    default: function LucideProjectIcon(props: { name: string; className: string }) {
      return createElement(lucideIconByName(props.name) ?? FolderCodeIcon, {
        className: props.className,
      });
    },
  })),
);

function DynamicProjectIconFallback() {
  return <FolderCodeIcon className="size-full text-inherit" />;
}

const PROJECT_ICONS: Record<ProjectIconName, ComponentType<{ className?: string }>> = {
  ai: BotIcon,
  book: BookOpenIcon,
  braces: BracesIcon,
  circuit: CircuitBoardIcon,
  cloud: CloudCogIcon,
  code: Code2Icon,
  database: DatabaseIcon,
  desktop: MonitorIcon,
  "folder-code": FolderCodeIcon,
  game: Gamepad2Icon,
  image: ImageIcon,
  layers: Layers3Icon,
  mobile: SmartphoneIcon,
  music: MusicIcon,
  package: PackageIcon,
  security: ShieldCheckIcon,
  server: ServerIcon,
  shopping: ShoppingBagIcon,
  terminal: TerminalIcon,
  test: FlaskConicalIcon,
  video: VideoIcon,
  web: Globe2Icon,
};

const PROJECT_ICON_COLOR_BY_NAME: Record<ProjectIconName, ProjectIconColor> = {
  ai: "violet",
  book: "amber",
  braces: "purple",
  circuit: "teal",
  cloud: "sky",
  code: "blue",
  database: "cyan",
  desktop: "indigo",
  "folder-code": "orange",
  game: "emerald",
  image: "pink",
  layers: "fuchsia",
  mobile: "lime",
  music: "fuchsia",
  package: "orange",
  security: "teal",
  server: "blue",
  shopping: "rose",
  terminal: "green",
  test: "yellow",
  video: "red",
  web: "sky",
};

// The slice of a project that decides its icon. Every surface must pass the
// project record itself (or a snapshot spread from it) so the saved title, favicon
// and icon override always travel together. Passing a display label as the title
// changes the automatic icon, which is how the command palette drifted once.
const DEFERRED_FAVICON_SETTLE_MS = 50;

export type ProjectFaviconProject = Pick<
  EnvironmentProject,
  "environmentId" | "workspaceRoot" | "title" | "faviconPath" | "projectIcon"
>;

interface ProjectFaviconProps {
  readonly project: ProjectFaviconProject;
  readonly className?: string | undefined;
  readonly fallbackIcon?: ComponentType<{ className?: string }> | undefined;
  /** Projects whose icon to show, in order, when this project has none. */
  readonly automaticIconProject?: Pick<ProjectFaviconProject, "title" | "workspaceRoot">;
  readonly fallbackProjects?: ReadonlyArray<ProjectFaviconProject>;
  /** The monogram shown when none of them has an icon. Defaults to this project's title. */
  readonly monogramTitle?: string;
  /** Defers automatic icon URL requests until the icon stays visible briefly. */
  readonly defer?: boolean | undefined;
}

function renderExplicitProjectIcon(
  icon: ProjectIconOverride | null | undefined,
  className?: string,
): ReactNode | null {
  if (icon?.kind === "monogram") {
    return <ProjectMonogram text={icon.text} color={icon.color} className={className} />;
  }
  if (icon?.kind === "emoji") {
    return (
      <ProjectFaviconFallback className={className} icon={FolderCodeIcon} emoji={icon.emoji} />
    );
  }
  if (icon?.kind === "lucide") {
    const colorClassName = projectIconColorClassName(icon.color);
    const iconClassName = cn(
      "inline-flex size-3.5 shrink-0 items-center justify-center",
      colorClassName,
      className,
    );
    return (
      <span aria-hidden="true" className={iconClassName}>
        <Suspense fallback={<DynamicProjectIconFallback />}>
          <LucideProjectIcon name={icon.name} className={cn("size-full", colorClassName)} />
        </Suspense>
      </span>
    );
  }
  return null;
}

export function ProjectFavicon(input: ProjectFaviconProps) {
  const explicit = renderExplicitProjectIcon(input.project.projectIcon, input.className);
  if (explicit !== null) return explicit;
  if (input.defer) return <DeferredAutomaticProjectFavicon {...input} />;
  return <AutomaticProjectFavicon {...input} />;
}

function previewProjectIcon(input: ProjectFaviconProps): ReactNode {
  const candidates = input.fallbackProjects
    ? [input.project, ...input.fallbackProjects]
    : [input.project];
  for (const candidate of candidates) {
    const explicit = renderExplicitProjectIcon(candidate.projectIcon, input.className);
    if (explicit !== null) return explicit;
    const cached = projectFaviconCache.peek({
      environmentId: candidate.environmentId,
      cwd: candidate.workspaceRoot,
      faviconPath: candidate.faviconPath,
    });
    if (cached && !isProjectFaviconFallbackUrl(cached)) {
      return (
        <img
          src={cached}
          alt=""
          className={cn("size-3.5 shrink-0 rounded-[25%] object-contain", input.className)}
        />
      );
    }
  }
  return (
    <ProjectFaviconFallback
      className={input.className}
      icon={input.fallbackIcon ?? FolderCodeIcon}
    />
  );
}

function DeferredAutomaticProjectFavicon(input: ProjectFaviconProps) {
  const [activated, setActivated] = useState(() => typeof IntersectionObserver === "undefined");
  if (activated) {
    return <AutomaticProjectFavicon {...input} />;
  }
  return (
    <span
      ref={(node) => {
        if (!node) return;
        const win = node.ownerDocument.defaultView ?? window;
        let frame: number | undefined;
        let timer: number | undefined;
        const cancel = () => {
          if (frame !== undefined) {
            win.cancelAnimationFrame(frame);
            frame = undefined;
          }
          if (timer !== undefined) {
            win.clearTimeout(timer);
            timer = undefined;
          }
        };
        const unobserve = observeIntersection(node, (entry) => {
          if (!entry.isIntersecting) {
            cancel();
            return;
          }
          if (frame !== undefined || timer !== undefined) return;
          frame = win.requestAnimationFrame(() => {
            frame = undefined;
            timer = win.setTimeout(() => {
              timer = undefined;
              setActivated(true);
            }, DEFERRED_FAVICON_SETTLE_MS);
          });
        });
        return () => {
          cancel();
          unobserve();
        };
      }}
      className="inline-flex shrink-0"
    >
      {previewProjectIcon(input)}
    </span>
  );
}

function AutomaticProjectFavicon(input: ProjectFaviconProps) {
  const { project } = input;
  const target = {
    environmentId: project.environmentId,
    cwd: project.workspaceRoot,
    faviconPath: project.faviconPath,
  };
  const src = useAtomValue(projectFaviconUrlAtom(target));
  const iconProject = input.automaticIconProject ?? project;
  const automaticIconName = input.fallbackIcon
    ? null
    : selectProjectIcon(iconProject.title, iconProject.workspaceRoot);
  const FallbackIcon =
    input.fallbackIcon ??
    (automaticIconName?.kind === "lucide" ? PROJECT_ICONS[automaticIconName.icon] : undefined);
  const fallbackEmoji = automaticIconName?.kind === "emoji" ? automaticIconName.emoji : undefined;
  const fallbackColorClassName =
    automaticIconName?.kind === "lucide"
      ? projectIconColorClassName(PROJECT_ICON_COLOR_BY_NAME[automaticIconName.icon])
      : undefined;

  if (!src || isProjectFaviconFallbackUrl(src)) {
    const [nextProject, ...laterProjects] = input.fallbackProjects ?? [];
    if (nextProject) {
      return (
        <ProjectFavicon
          project={nextProject}
          className={input.className}
          fallbackIcon={input.fallbackIcon}
          fallbackProjects={laterProjects}
          automaticIconProject={iconProject}
        />
      );
    }
    return (
      <ProjectFaviconFallback
        className={input.className}
        icon={FallbackIcon}
        emoji={fallbackEmoji}
        colorClassName={fallbackColorClassName}
      />
    );
  }

  const cacheKey = getProjectFaviconResourceKey(
    project.environmentId,
    project.workspaceRoot,
    project.faviconPath,
  );

  return (
    <ProjectFaviconImage
      key={cacheKey}
      src={src}
      className={input.className}
      fallbackIcon={FallbackIcon}
      fallbackEmoji={fallbackEmoji}
      fallbackColorClassName={fallbackColorClassName}
      // An icon too large to cache inline loads from a signed URL that expires.
      onRemoteLoadError={() => refreshProjectFaviconUrl(target)}
    />
  );
}

function ProjectFaviconFallback({
  className,
  colorClassName,
  icon: Icon,
  emoji,
}: {
  readonly className?: string | undefined;
  readonly colorClassName?: string | undefined;
  readonly icon?: ComponentType<{ className?: string }> | undefined;
  readonly emoji?: string | undefined;
}) {
  if (emoji) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-3.5 shrink-0 items-center justify-center leading-none [container-type:size] container-unskipped",
          className,
        )}
      >
        <span className="text-[length:80cqh] leading-none">{emoji}</span>
      </span>
    );
  }

  const FallbackIcon = Icon ?? FolderCodeIcon;
  return (
    <FallbackIcon
      className={cn("size-3.5 shrink-0", colorClassName ?? "text-icon-muted", className)}
    />
  );
}

function ProjectFaviconImage({
  src,
  className,
  fallbackIcon: FallbackIcon,
  fallbackEmoji,
  fallbackColorClassName,
  onRemoteLoadError,
}: {
  readonly src: string;
  readonly className?: string | undefined;
  readonly fallbackIcon?: ComponentType<{ className?: string }> | undefined;
  readonly fallbackEmoji?: string | undefined;
  readonly fallbackColorClassName?: string | undefined;
  readonly onRemoteLoadError: () => void;
}) {
  const [displayedSrc, setDisplayedSrc] = useState<string | null>(() =>
    src.startsWith("data:image/") ? src : null,
  );
  // One refresh per failure: a fresh URL for a file that cannot load would fail again.
  const [refreshedAfterError, setRefreshedAfterError] = useState(false);
  const isLoading = displayedSrc !== src;
  const handleLoadError = (failedSrc: string) => {
    setDisplayedSrc((currentSrc) => (currentSrc === failedSrc ? null : currentSrc));
    if (failedSrc.startsWith("data:") || refreshedAfterError) return;
    setRefreshedAfterError(true);
    onRemoteLoadError();
  };

  return (
    <>
      {displayedSrc === null ? (
        <ProjectFaviconFallback
          className={className}
          icon={FallbackIcon}
          emoji={fallbackEmoji}
          colorClassName={fallbackColorClassName}
        />
      ) : null}
      {displayedSrc ? (
        <img
          src={displayedSrc}
          alt=""
          className={cn("size-3.5 shrink-0 rounded-[25%] object-contain", className)}
          onError={() => handleLoadError(displayedSrc)}
        />
      ) : null}
      {isLoading ? (
        // The attribute, not just the class: preflight hides [hidden] with !important, which
        // unlayered rules such as `.chat-markdown img` cannot override.
        <img
          src={src}
          alt=""
          hidden
          className="hidden"
          onLoad={() => {
            setDisplayedSrc(src);
            setRefreshedAfterError(false);
          }}
          onError={() => handleLoadError(src)}
        />
      ) : null}
    </>
  );
}

export function ProjectIconGlyph(props: { icon: ProjectIconOverride; className: string }) {
  return renderExplicitProjectIcon(props.icon, props.className);
}

export function ThreadGroupIcon(props: { icon: ThreadGroup["icon"]; className: string }) {
  return props.icon ? (
    <ProjectIconGlyph icon={props.icon} className={props.className} />
  ) : (
    <ListTreeIcon className={props.className} />
  );
}
