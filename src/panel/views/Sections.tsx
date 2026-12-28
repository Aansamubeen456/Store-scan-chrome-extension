// A store's view in tabs (docs/DESIGN.md §12.5), so that one thing shows at a time. What a tab hides
// stays where it was and goes on working; the tab says so while a job of it runs or waits for the user.
import {
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { JobRecord } from '../../core/jobs/job';
import { jobsOfStore } from '../../db/jobs';
import { STRINGS } from '../../shared/strings';
import { CatalogContext } from '../catalog';
import { sectionOfJob } from '../job-sections';
import { SectionsContext, type SectionId, type SectionTools } from '../sections';
import { Icon } from './Icon';

const S = STRINGS.sections;

type Mark = keyof typeof S.marks;

/** What the jobs of each section are doing: one that waits for the user counts first. */
function marksOf(jobs: readonly JobRecord[]): Partial<Record<SectionId, Mark>> {
  const marks: Partial<Record<SectionId, Mark>> = {};
  for (const job of jobs) {
    const id = sectionOfJob(job);
    if (job.state === 'paused') marks[id] = 'waiting';
    else if (job.state === 'running' || job.state === 'queued') marks[id] ??= 'working';
  }
  return marks;
}

function useMarks(storeKey: string): Partial<Record<SectionId, Mark>> {
  const tools = use(CatalogContext);
  const [marks, setMarks] = useState<Partial<Record<SectionId, Mark>>>({});
  useEffect(() => {
    if (tools === null) return;
    let live = true;
    const refresh = (): void =>
      void jobsOfStore(tools.db, storeKey).then(
        (jobs) => {
          if (live) setMarks(marksOf(jobs));
        },
        () => undefined,
      );
    refresh();
    const stop = tools.engine.follow(refresh);
    return () => {
      live = false;
      stop();
    };
  }, [tools, storeKey]);
  return marks;
}

function Tabs({
  ids,
  shown,
  storeKey,
  counts,
  onShow,
}: {
  ids: readonly SectionId[];
  shown: SectionId;
  storeKey: string;
  counts: Partial<Record<SectionId, number>>;
  onShow(id: SectionId): void;
}) {
  const marks = useMarks(storeKey);
  const list = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent): void => {
    const at = ids.indexOf(shown);
    const to = {
      ArrowRight: (at + 1) % ids.length,
      ArrowLeft: (at + ids.length - 1) % ids.length,
      Home: 0,
      End: ids.length - 1,
    }[event.key];
    const next = to === undefined ? undefined : ids[to];
    if (next === undefined) return;
    event.preventDefault();
    onShow(next);
    list.current?.querySelector<HTMLButtonElement>(`#tab-${next}`)?.focus();
  };
  return (
    <div ref={list} className="tabs" role="tablist" aria-label={S.label} aria-live="off">
      {ids.map((id) => {
        const mark = marks[id];
        const n = counts[id] ?? 0;
        return (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            className="tabs__tab"
            aria-selected={id === shown}
            aria-controls={`section-${id}`}
            // One stop for the Tab key: the arrow keys go from tab to tab.
            tabIndex={id === shown ? 0 : -1}
            title={mark === undefined ? undefined : S.marks[mark].title}
            onClick={() => onShow(id)}
            onKeyDown={move}
          >
            <Icon name={id} />
            {S.names[id]}
            {mark !== undefined ? (
              <>
                {' '}
                <span className="tabs__badge" data-mark={mark} aria-hidden="true">
                  {S.marks[mark].sign}
                </span>
                <span className="visually-hidden">{S.marks[mark].said}</span>
              </>
            ) : n > 0 ? (
              <>
                {' '}
                <span className="tabs__badge">{n}</span>
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** `ids` empty: no tabs, and every section shows, one below the other. */
export function Sections({
  ids,
  storeKey,
  chosen,
  onChoose,
  children,
}: {
  ids: readonly SectionId[];
  storeKey: string;
  /** What the user chose last: kept while the page they are on doesn't have it. */
  chosen: SectionId;
  onChoose(id: SectionId): void;
  children: ReactNode;
}) {
  const [counts, setCounts] = useState<Partial<Record<SectionId, number>>>({});
  const shown = ids.includes(chosen) ? chosen : (ids[0] ?? null);
  const count = useCallback(
    (id: SectionId, n: number | null) => setCounts((now) => ({ ...now, [id]: n ?? 0 })),
    [],
  );
  const tools = useMemo<SectionTools>(
    () => ({ shown, show: onChoose, count }),
    [shown, onChoose, count],
  );
  return (
    <SectionsContext value={tools}>
      {shown === null ? null : (
        <Tabs ids={ids} shown={shown} storeKey={storeKey} counts={counts} onShow={onChoose} />
      )}
      {children}
    </SectionsContext>
  );
}

/**
 * One section's place. Not read out as it changes, or a screen reader would say all of it whenever its
 * tab is opened: what is worth saying inside it says so itself.
 */
export function SectionPanel({ id, children }: { id: SectionId; children: ReactNode }) {
  const { shown } = use(SectionsContext);
  return (
    <div
      className="stack"
      aria-live="off"
      hidden={shown !== null && shown !== id}
      {...(shown === null
        ? {}
        : { role: 'tabpanel', id: `section-${id}`, 'aria-labelledby': `tab-${id}` })}
    >
      {children}
    </div>
  );
}
