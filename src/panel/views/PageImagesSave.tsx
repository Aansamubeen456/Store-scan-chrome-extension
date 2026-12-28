// The "Save images" dialog of a page's images (SRS F10, F11): the images chosen in the list, with
// the choices every image dialog has. Saving asks for the images themselves; nothing did before.
import { useMemo } from 'react';
import type { PageScan } from '../../app/page-images';
import { pageNamingRules } from '../../app/product-images';
import { writeSetting } from '../../app/settings';
import type { FoundImage } from '../../core/images/found';
import { countPageImages, isRewritable, planPageImages } from '../../core/images/page-plan';
import { EXTENSIONS } from '../../core/images/type';
import { DRAWING_WIDTH } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { usePageRules, useSwitchedOff, useTriedRules, useUrlRules } from '../lists';
import { ConvertOptions, NameOptions, SaveForm, SumLines, useFileSettings } from './ImageOptions';
import { Icon } from './Icon';
import { SettingCheck } from './SettingSelect';
import { UrlRules } from './UrlRules';

const I = STRINGS.images;
const P = STRINGS.pageImages;

/** The same list as long as it says the same, so that rules aren't tried again for nothing. */
function useAddresses(chosen: readonly FoundImage[]): readonly string[] {
  const addresses = useMemo(() => chosen.filter(isRewritable).map(({ url }) => url), [chosen]);
  const text = addresses.join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the text says all there is in the list
  return useMemo(() => addresses, [text]);
}

function PageForm({
  tools,
  scan,
  chosen,
}: {
  tools: CatalogTools;
  scan: PageScan;
  chosen: readonly FoundImage[];
}) {
  const { url, title, at, origin } = scan;
  const settings = useFileSettings();
  const rules = useUrlRules();
  const pageRules = usePageRules(tools.pages, scan, rules);
  const addresses = useAddresses(chosen);
  const tried = useTriedRules(addresses, pageRules?.used ?? null);
  useSwitchedOff(tried);
  const rewrites = tried?.made;
  const count = useMemo(
    () => countPageImages(chosen, origin, rewrites),
    [chosen, origin, rewrites],
  );
  const [first] = chosen;
  const example =
    settings === null || first === undefined
      ? undefined
      : planPageImages([first], { url, title }, pageNamingRules(settings), true)[0]?.places[0];
  const format = settings?.imageFormat ?? 'original';
  const known = first === undefined || first.format === 'unknown' ? 'jpeg' : first.format;
  return (
    <div className="export">
      <SaveForm
        tools={tools}
        settings={settings}
        count={count}
        busy={scan.state === 'scanning' ? P.readingPage : tried === null ? P.applyingRules : null}
        notes={[
          ...(count.blobs > 0 ? [P.blobs] : []),
          ...(count.moved > 0 ? [P.moved(count.moved)] : []),
          ...(count.drawings > 0 ? [P.colours] : []),
          ...(count.drawings > 0 && format !== 'original' ? [P.drawingWidth(DRAWING_WIDTH)] : []),
          P.copyright,
        ]}
        summary={(sum) => <SumLines sum={sum} settings={settings} />}
        onStart={(target, _sum, now) =>
          tools.images.startPage(
            {
              ...target,
              page: { url, title, at },
              images: chosen,
              ...(rewrites === undefined ? {} : { rewrites }),
            },
            now,
          )
        }
      >
        {settings === null ? null : (
          <>
            <ConvertOptions settings={settings} asIs={P.formatsAsIs} />
            <NameOptions
              settings={settings}
              template="pageNameTemplate"
              names={P.nameRules}
              help={P.templateHint}
            />
            {example === undefined ? null : (
              <p className="panel__muted">
                {I.example(`${example.path}${EXTENSIONS[format === 'original' ? known : format]}`)}
              </p>
            )}
            <UrlRules
              pages={tools.pages}
              scan={scan}
              addresses={addresses}
              rules={rules}
              pageRules={pageRules}
              tried={tried}
            />
            <SettingCheck
              label={I.addManifest}
              value={settings.imageManifest}
              onPick={(next) => writeSetting('imageManifest', next)}
            />
          </>
        )}
      </SaveForm>
    </div>
  );
}

export function PageImagesSave({
  tools,
  scan,
  chosen,
  open,
  onOpen,
}: {
  tools: CatalogTools;
  scan: PageScan;
  chosen: readonly FoundImage[];
  open: boolean;
  onOpen(open: boolean): void;
}) {
  const none = chosen.length === 0;
  return (
    <div className="export__block">
      <button
        type="button"
        className="primary wide"
        aria-expanded={open && !none}
        disabled={none}
        onClick={() => onOpen(!open)}
      >
        <Icon name="download" />
        {P.save}
      </button>
      {none ? <p className="panel__muted">{P.chooseFirst}</p> : null}
      {open && !none ? (
        <section aria-label={P.saveHeading}>
          <PageForm tools={tools} scan={scan} chosen={chosen} />
        </section>
      ) : null}
    </div>
  );
}
