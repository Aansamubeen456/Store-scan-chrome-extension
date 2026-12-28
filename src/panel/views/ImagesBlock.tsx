// The "Save images" dialog (SRS F9, F11; docs/DESIGN.md §9.1): which products, how many images and
// roughly how much, how files are named, and what isn't saved. Above the user's own number of images
// it starts only with their OK. Shared by the product list, a loaded collection and one product.
import { useEffect, useId, useRef, useState } from 'react';
import { countImages, namingRules } from '../../app/product-images';
import { writeSetting } from '../../app/settings';
import type { ProductRecord } from '../../core/catalog/record';
import type { ProductImagesKind } from '../../core/images/job';
import { examplePath, type ImageCount, type ImageSum } from '../../core/images/plan';
import { EXTENSIONS } from '../../core/images/type';
import type { ProductsSnapshotRow } from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { changeImagesView, useImagesView } from '../imagesView';
import {
  ConvertOptions,
  NameOptions,
  SaveForm,
  SumLines,
  useFileSettings,
  type FileSettings,
} from './ImageOptions';
import { Icon } from './Icon';
import { SettingCheck, SettingSelect } from './SettingSelect';

const I = STRINGS.images;
const FOLDERS = ['perProduct', 'flat'] as const;
const DUPLICATES = ['everyFolder', 'storeOnce'] as const;

/** One way to choose the products; without ids it is everything the load holds. */
export interface ImagesChoice {
  kind: ProductImagesKind;
  count: number;
  productIds?: readonly string[];
}

/** Why saving has to wait: the products are still loading, or images are being saved. */
export type ImagesBusy = 'loading' | 'saving' | null;

type Counted =
  | { state: 'counting' }
  | { state: 'failed' }
  | { state: 'ready'; count: ImageCount; sample: ProductRecord | null };

const COUNTING: Counted = { state: 'counting' };

/** The images behind a choice, counted by the rules the job will follow. */
function useImageCount(
  { db }: CatalogTools,
  { id, origin }: ProductsSnapshotRow,
  productIds: readonly string[] | undefined,
): Counted {
  const [counted, setCounted] = useState<{ of: unknown; is: Counted }>({ of: null, is: COUNTING });
  useEffect(() => {
    const stop = new AbortController();
    countImages(db, { id, origin }, productIds ?? null, stop.signal).then(
      (found) => {
        if (found !== null) setCounted({ of: productIds, is: { state: 'ready', ...found } });
      },
      () => {
        if (!stop.signal.aborted) setCounted({ of: productIds, is: { state: 'failed' } });
      },
    );
    return () => stop.abort();
  }, [db, id, origin, productIds]);
  // Another choice's number is never shown, not even while its own is on the way.
  return counted.of === productIds ? counted.is : COUNTING;
}

function CountLines({
  counted,
  sum,
  settings,
}: {
  counted: Counted;
  sum: ImageSum;
  settings: FileSettings | null;
}) {
  if (counted.state !== 'ready') {
    return <p role="status">{counted.state === 'counting' ? I.counting : I.countFailed}</p>;
  }
  const { count } = counted;
  const notes = [
    ...(sum.repeats > 0 ? [I.repeats(sum.repeats)] : []),
    ...(count.without > 0 ? [I.without(count.without)] : []),
    ...(count.badAddress > 0 ? [I.badAddress(count.badAddress)] : []),
  ];
  return (
    <>
      <SumLines sum={sum} settings={settings} />
      {notes.length === 0 ? null : (
        <ul className="panel__list">
          {notes.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function FileOptions({
  settings,
  sample,
  origin,
}: {
  settings: FileSettings;
  sample: ProductRecord | null;
  origin: string;
}) {
  const example = sample === null ? null : examplePath(sample, origin, namingRules(settings));
  const { imageFormat } = settings;
  const extension = EXTENSIONS[imageFormat === 'original' ? 'jpeg' : imageFormat];
  return (
    <>
      <ConvertOptions settings={settings} />
      <SettingSelect
        label={I.folders}
        value={settings.imageFolders}
        options={FOLDERS}
        names={I.folderNames}
        onPick={(next) => writeSetting('imageFolders', next)}
      />
      <NameOptions
        settings={settings}
        template="nameTemplate"
        names={I.nameRules}
        help={I.templateHint}
      />
      {example === null ? null : (
        <p className="panel__muted">{I.example(`${example}${extension}`)}</p>
      )}
      <SettingSelect
        label={I.duplicates}
        value={settings.duplicateImages}
        options={DUPLICATES}
        names={I.duplicateRules}
        onPick={(next) => writeSetting('duplicateImages', next)}
      />
      <SettingCheck
        label={I.addManifest}
        value={settings.imageManifest}
        onPick={(next) => writeSetting('imageManifest', next)}
      />
    </>
  );
}

interface FormProps {
  tools: CatalogTools;
  snapshot: ProductsSnapshotRow;
  /** Widest first; the last one is chosen at first. */
  choices: readonly ImagesChoice[];
  busy: ImagesBusy;
  /** Names the job's folder: one product's handle, or a collection's. */
  handle?: string;
}

function ImagesForm({
  tools,
  snapshot,
  choices,
  choice,
  busy,
  handle,
  onKind,
}: FormProps & { choice: ImagesChoice; onKind(kind: ProductImagesKind): void }) {
  const counted = useImageCount(tools, snapshot, choice.productIds);
  const settings = useFileSettings();
  const group = useId();
  return (
    <div className="export">
      {choices.length > 1 ? (
        <fieldset>
          <legend>{STRINGS.export.scope}</legend>
          {choices.map(({ kind, count }) => (
            <label key={kind}>
              <input
                type="radio"
                name={`${group}-scope`}
                checked={kind === choice.kind}
                onChange={() => onKind(kind)}
              />{' '}
              {kind === 'product' ? I.scopeProduct : STRINGS.export.scopes[kind](count)}
            </label>
          ))}
        </fieldset>
      ) : null}
      <SaveForm
        tools={tools}
        settings={settings}
        count={counted.state === 'ready' ? counted.count : null}
        busy={busy === null ? null : busy === 'loading' ? STRINGS.export.busy : I.busy}
        notes={[I.imagesOnly, I.largest, I.copyright]}
        summary={(sum) => <CountLines counted={counted} sum={sum} settings={settings} />}
        onStart={(target, sum, now) =>
          tools.images.start(
            {
              ...target,
              source: snapshot,
              kind: choice.kind,
              products: choice.count,
              images: sum,
              ...(choice.productIds === undefined ? {} : { productIds: choice.productIds }),
              ...(handle === undefined ? {} : { handle }),
            },
            now,
          )
        }
      >
        {settings === null ? null : (
          <FileOptions
            settings={settings}
            sample={counted.state === 'ready' ? counted.sample : null}
            origin={snapshot.origin}
          />
        )}
      </SaveForm>
    </div>
  );
}

export function ImagesBlock({
  label = I.open,
  ...form
}: FormProps & {
  /** The button's text, where several are on the page. */
  label?: string;
}) {
  const { snapshot, choices } = form;
  const last = choices.at(-1);
  // One product's dialog is its own, also where the whole list's is on the same page.
  const key = last?.kind === 'product' ? `${snapshot.id}:${form.handle ?? ''}` : snapshot.id;
  const { open, kind, focus } = useImagesView(key);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focus) return;
    button.current?.focus();
    changeImagesView(key, { focus: false });
  }, [focus, key]);
  // The narrowest choice first in line: a selection, then a filter, then everything.
  const choice = choices.find((one) => one.kind === kind) ?? last;

  return (
    <div className="export__block">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        onClick={() => changeImagesView(key, { open: !open })}
      >
        <Icon name="images" />
        {label}
      </button>
      {open && choice !== undefined ? (
        <section aria-label={I.heading}>
          <ImagesForm
            {...form}
            choice={choice}
            onKind={(next) => changeImagesView(key, { kind: next })}
          />
        </section>
      ) : null}
    </div>
  );
}
