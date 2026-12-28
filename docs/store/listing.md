# The Chrome Web Store item

Everything the Developer Dashboard asks for, ready to paste. A draft: nothing has been uploaded.
Chrome's rules were read on 2026-12-28 ([listing](https://developer.chrome.com/docs/webstore/cws-dashboard-listing),
[images](https://developer.chrome.com/docs/webstore/images),
[privacy](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy),
[user data](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)).

## Before the first upload

These are for the person who owns the developer account. None can be done from this project.

1. **A developer account** at `https://chrome.google.com/webstore/devconsole`, with its one-time fee and
   2-step verification. The contact address can be seen by everyone, so use one that may be public.
2. **The privacy policy has to be public** at the address below. It is, once this file's commit is pushed.
3. **Make the release** ([release.md](../qa/release.md)) and upload `store-scan-<version>-web-store.zip`.
   That ZIP has no `key` in its manifest, which the store refuses in a first upload.
4. **Choose who sees it.** "Unlisted" (only people with the link) is a good first step.

**Afterwards, once:** the store gives the item an ID of its own. To give team installs the same one, copy
the item's public key from the dashboard (Package → View public key) into `key` in `manifest.json`. That
changes the team's ID, and Chrome keeps data by ID: everyone saves a history backup and a settings file
first, and imports them afterwards. The ID in [install.md](../install.md) and in the manifest's test
changes with it.

## Store listing

**Name** (from the manifest): Store Scan

**Summary** (from the manifest, at most 132 characters):

> Save a website’s content: Shopify product data, images and screenshots. What it reads stays on your computer.

**Description:**

```text
Store Scan saves what a website shows: a Shopify store's products and collections, a page's images, and screenshots. It works on your computer. It has no server, no account and no tracking.

ON A SHOPIFY STORE
• See the store's details, its theme and its apps, each with what it was recognised by.
• Load all public products and collections. Search, filter and sort them, by best-selling too.
• Export a CSV that Shopify can import, a CSV for your spreadsheet, or JSON.
• Save the product images as a ZIP, sorted into folders.
• See what changed since your last visit: prices, products, theme and apps.

ON ANY PAGE
• Find the page's images, pick the ones you want, and save them as they are or as JPG, PNG or WebP, in the size you choose.
• Take a screenshot of what is shown, the whole page, one part of it, or an area you draw.

HONEST RESULTS
• Every job ends with a report: what was saved, what is missing, and why.
• What a store doesn't publish stays blank. Nothing is guessed.

PRIVATE
• What Store Scan reads stays in your browser and in the files you save.
• It reads a page only after you click its icon there.
• It asks for access to another site only when you save images from it, one site at a time, and gives that access back afterwards unless you tell it to keep it.
• Updates of the app list are optional and off at first.

PLEASE NOTE
Product texts and photos belong to the store owner. Use Store Scan for research, or for stores you own or have permission to copy. It doesn't get around passwords, logins or bot protection.

Store Scan isn't made by or connected with Shopify. Shopify is a trademark of Shopify Inc.
```

| Field | Value |
| --- | --- |
| Category | Developer Tools; "Tools" would fit too |
| Language | English |
| Homepage URL | `https://github.com/Aansamubeen456/Store-scan-chrome-extension` |
| Support URL | `https://github.com/Aansamubeen456/Store-scan-chrome-extension/issues` |
| Official URL | None: it is for a website that Google has verified as yours |
| Mature content | No |

**Pictures** (in [images](images), made by `npm run store:images` from a made-up store). Make them again
after the panel's looks change.

| File | For |
| --- | --- |
| The 128 × 128 icon | In the ZIP |
| `screenshot-1.png` to `screenshot-5.png`, 1280 × 800 | Screenshots, in this order. One is required, five are allowed |
| `promo-small.png`, 440 × 280 | The small promo tile. Optional |

## Privacy

**Single purpose:**

> Save a website's content to the user's computer: a Shopify store's public product data, a page's images, and screenshots.

**Why each permission is needed:**

| Permission | Text for the dashboard |
| --- | --- |
| `activeTab` | Reads the page the user clicked the icon on, and nothing else: the store's details, its images, or a screenshot. Used instead of access to all sites. |
| `scripting` | Runs the extension's own packaged script in that page after the click. It reads what the page says about its store and images, shows the outline while the user picks an image or an area, and scrolls the page for a full-page screenshot, then puts it back. |
| `sidePanel` | The extension's whole interface is in Chrome's side panel, beside the page it is about. |
| `contextMenus` | Adds one entry, "Scan with Store Scan", which does the same as a click on the icon. |
| `storage` | Keeps the user's settings on this computer. |
| `unlimitedStorage` | Keeps the products the user loaded, so that they can be searched, exported and compared later. A large store has up to 25,000 products. Nothing is uploaded. |
| `downloads` | Saves the files the user asks for: CSV, JSON, ZIP, images and screenshots. |
| `offscreen` | A screenshot at the window's full width needs the side panel closed. A hidden page of the extension then puts the picture together and makes the file. |
| Host permissions (`https://*/*`, `http://*/*`, optional) | Asked for at runtime, never at install, and only for the exact sites whose images the user is about to save. The access is removed when the job ends, unless the user chooses to keep it. The wide pattern is there because the sites can't be known beforehand; the extension never asks for all of them. |

**Remote code:** No, I am not using remote code. The optional app list is data: a signed JSON file with
names and address patterns. It is checked against a list of allowed fields and never run.

**Data usage.** Chrome wants what is handled on the user's computer declared too, even when it is never
sent. The names on the form can differ a little from these:

| Kind of data | Tick | Why |
| --- | --- | --- |
| Website content | **Yes** | Products, images and screenshots, which is its purpose |
| Web history | **Yes** | The history lists the stores the user opened with Store Scan, and when. On this computer only |
| Personally identifiable, health, financial, authentication, personal communications, location, user activity | No | It doesn't look for or keep any of these |

All three certifications can be given: the data isn't sold or passed on, isn't used for anything but the
single purpose, and isn't used to judge anyone's credit.

**Privacy policy URL:**
`https://github.com/Aansamubeen456/Store-scan-chrome-extension/blob/main/docs/store/privacy-policy.md`

## Notes for the reviewer

> No account is needed. Open https://theme-dawn-demo.myshopify.com (Shopify's own demo store) and click the Store Scan icon. The side panel shows the store. Open its "Products" tab and press "Load all products", then "Export…" to save a CSV. On any other page, "Images on this page" lists its images, and "Screenshots" saves a picture of it. App-list updates are off until they are allowed on the welcome page or in Settings.
