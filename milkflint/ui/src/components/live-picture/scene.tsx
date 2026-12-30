// Draws a scene (./model.ts): icons with their names, lines, and lights that run along the lines.
import {
  EthernetPortIcon,
  GlobeIcon,
  HouseIcon,
  LaptopIcon,
  LockKeyholeIcon,
  type LucideIcon,
  MonitorSmartphoneIcon,
  PlugIcon,
  RouterIcon,
  ServerIcon,
  SettingsIcon,
  ShieldIcon,
  SmartphoneIcon,
  UsersIcon,
  WifiIcon,
} from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { useWidth } from '@/hooks/use-width';
import { cn } from '@/lib/utils';
import { PictureFrame } from './frame';
import {
  asIs,
  type Change,
  curve,
  differs,
  type DrawnScene,
  HALF,
  type IconName,
  pathOf,
  place,
  preview,
  type Scene,
  split,
  type Tone,
} from './model';

const icons: Record<IconName, LucideIcon> = {
  device: MonitorSmartphoneIcon,
  phone: SmartphoneIcon,
  laptop: LaptopIcon,
  plug: PlugIcon,
  port: EthernetPortIcon,
  wifi: WifiIcon,
  home: HouseIcon,
  router: RouterIcon,
  internet: GlobeIcon,
  server: ServerIcon,
  shield: ShieldIcon,
  vpn: LockKeyholeIcon,
  settings: SettingsIcon,
  users: UsersIcon,
};

const colors: Record<Tone, string> = {
  default: 'var(--chart-2)',
  primary: 'var(--primary)',
  info: 'var(--info)',
  success: 'var(--success)',
  warning: 'var(--warning)',
  destructive: 'var(--destructive)',
  muted: 'var(--muted-foreground)',
};

const fade: Record<Change, string> = { same: '', new: '', gone: 'opacity-40' };

export function SceneView({ scene }: { scene: DrawnScene }): ReactElement {
  const [ref, width] = useWidth();
  const { at, across, height } = place(scene.nodes, width);
  const across0 = Math.max(
    1,
    ...[...new Set(scene.nodes.map((x) => x.col))].map((c) => scene.nodes.filter((x) => x.col === c).length),
  );
  const room = across ? width / new Set(scene.nodes.map((x) => x.col)).size : width / across0;
  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <>
          <svg className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
            {scene.links.map((l) => {
              const a = at.get(l.from);
              const b = at.get(l.to);
              if (a === undefined || b === undefined) return null;
              const whole = curve(a, b, across);
              const [first, rest] = split(whole, 0.6);
              const stops = l.blocked === true;
              const run = pathOf(stops ? first : whole);
              const color = colors[stops ? 'destructive' : (l.tone ?? 'default')];
              const gate = first[3];
              const moves = l.change !== 'gone' && l.flow !== undefined && l.flow !== 'none';
              return (
                <g
                  key={`${l.id}/${l.change}`}
                  className={cn('live-line', fade[l.change])}
                  data-change={l.change}
                  data-link={l.id}
                >
                  <path
                    d={run}
                    fill="none"
                    stroke={color}
                    strokeWidth={2}
                    strokeOpacity={0.4}
                    strokeLinecap="round"
                    strokeDasharray={l.change === 'same' ? undefined : '1 6'}
                  />
                  {stops && (
                    <path
                      d={pathOf(rest)}
                      fill="none"
                      stroke="var(--muted-foreground)"
                      strokeOpacity={0.25}
                      strokeDasharray="2 6"
                    />
                  )}
                  {moves && (
                    <path
                      d={run}
                      pathLength={100}
                      fill="none"
                      stroke={color}
                      strokeWidth={3.5}
                      strokeLinecap="round"
                      className="live-light"
                      data-flow={l.flow}
                    />
                  )}
                  {moves && l.back === true && !stops && (
                    <path
                      d={run}
                      pathLength={100}
                      fill="none"
                      stroke={color}
                      strokeWidth={3.5}
                      strokeLinecap="round"
                      className="live-light live-light-back"
                      data-flow={l.flow}
                    />
                  )}
                  {stops && (
                    <g transform={`translate(${String(gate.x)} ${String(gate.y)})`}>
                      <circle r={9} fill="var(--card)" stroke={color} strokeWidth={2} />
                      <path d="M-3.5 -3.5L3.5 3.5M3.5 -3.5L-3.5 3.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
          {scene.links.map((l) => {
            const a = at.get(l.from);
            const b = at.get(l.to);
            if (l.label === undefined || l.change === 'gone' || a === undefined || b === undefined) return null;
            const mid = split(curve(a, b, across), l.blocked === true ? 0.3 : 0.5)[0][3];
            return (
              <span
                key={`${l.id}/label`}
                className="absolute max-w-28 -translate-x-1/2 -translate-y-1/2 truncate rounded-sm bg-card px-1 text-xs text-muted-foreground tabular"
                style={{ left: mid.x, top: mid.y }}
              >
                {l.label}
              </span>
            );
          })}
          <ul className="contents">
            {scene.nodes.map((x) => {
              const p = at.get(x.id);
              if (p === undefined) return null;
              const Icon = icons[x.icon];
              const color = colors[x.tone ?? 'muted'];
              return (
                <li
                  key={x.id}
                  data-change={x.change}
                  className={cn('absolute flex -translate-x-1/2 flex-col items-center gap-1 text-center', fade[x.change])}
                  style={{ left: p.x, top: p.y - HALF, width: Math.min(room - 4, 150) }}
                >
                  <span
                    className={cn(
                      'flex size-11 shrink-0 items-center justify-center rounded-xl border-2 bg-card',
                      x.change === 'new' && 'border-dashed',
                    )}
                    style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, color }}
                  >
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="flex max-w-full min-w-0 flex-col rounded-sm bg-card px-1 leading-tight">
                    <span className={cn('truncate text-xs font-medium', x.change === 'gone' && 'line-through')} title={x.label}>
                      {x.label}
                    </span>
                    {x.sub !== undefined && (
                      <span className="truncate text-xs text-muted-foreground tabular" title={x.sub}>
                        {x.sub}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** A picture of what is saved, and of what a save would make of it. */
export function LivePicture({
  title,
  now,
  next,
  action,
  bare,
  children,
}: {
  title: string;
  now: Scene;
  /** The form as a scene; without changes it is the same as `now`. */
  next: Scene;
  action?: ReactNode;
  bare?: boolean;
  /** Choices above the picture. */
  children?: ReactNode;
}): ReactElement {
  const changed = differs(now, next);
  return (
    <PictureFrame
      title={title}
      changed={changed}
      text={(view) => (view === 'after' ? next.text : now.text)}
      action={action}
      {...(bare === undefined ? {} : { bare })}
    >
      {(view) => (
        <>
          {children}
          <SceneView scene={view === 'after' ? preview(now, next) : asIs(now)} />
        </>
      )}
    </PictureFrame>
  );
}
