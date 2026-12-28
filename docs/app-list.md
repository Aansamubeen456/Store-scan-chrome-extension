# Publishing the app list

How to put a newer list of apps and themes where Store Scan can fetch it (SRS F15, DESIGN §11.5).
The address is `https://aansamubeen456.github.io/Store-scan-chrome-extension/`, set in
`data/update-source.json` with the public half of the signing key.

The list lives in this project's own repository, on a branch of its own, `app-list`. That branch
holds the list and nothing else, and GitHub Pages serves only that branch: the code and these
documents are not part of the site. The folder `app-list/` in the project is a checkout of it; git
ignores the folder on `main`.

**The repository has to stay public.** GitHub's free plan serves Pages only from public
repositories. If it becomes private, every Store Scan in use stops finding updates and keeps the
list it has. The same happens if the account or the repository is renamed.

## Once

Steps 1–3 were done on 2026-12-23: key `k1`, list version 2, Pages on for `app-list`. They stay here
for a new key or a new place.

1. **Make the signing key**, outside every project:

   ```powershell
   npm run key:fingerprints -- --out "$env:USERPROFILE\Documents\store-scan-list-key.pem"
   ```

   The private half is that file. Its public half is added to `data/update-source.json`.
   **Keep two separate backups of the file, and never put it in a repository, a chat or an email.**
   Whoever has it can sign lists that every Store Scan accepts. If it is lost, only a new version of
   Store Scan can bring a new key.

2. **Publish the first list**: steps 2 and 3 below.

3. **Switch Pages on**, once the branch is on GitHub: Settings → Pages → Deploy from a branch →
   `app-list`, `/ (root)`. Not `main`: that would put the code and documents on the site.

4. **Build Store Scan again** and press "Check now" in Settings, under "App list". Its own list has the same
   version, so the answer is "this is the newest list": the address works. A first real update, with
   the signature checked, needs a list one version higher.

On another computer, `git worktree add app-list app-list` brings the folder back.

## Each time

1. Change `data/fingerprints.json`. Raise `version` by one and set `publishedAt` to today. Every new
   fact needs its source (F4); write it down as in `docs/qa/app-list-v3.md`. Run `npm test`.
2. Sign it:

   ```powershell
   npm run sign:fingerprints -- --key "$env:USERPROFILE\Documents\store-scan-list-key.pem" --to app-list
   ```

   It refuses a list Store Scan would refuse, a version that isn't newer than the published one, and
   a key Store Scan doesn't hold. It sends nothing.
3. Add the text it prints to `app-list/CHANGELOG.md`, then commit and push that folder's branch:

   ```powershell
   git -C app-list add --all
   ```

   ```powershell
   git -C app-list commit -m "Publish the app list"
   ```

   ```powershell
   git -C app-list push -u origin app-list
   ```
4. In Store Scan, open Settings and "App list", allow updates and press "Check now". Pages can take a few minutes
   to show a new file. Do this before building Store Scan again: a new build already holds the new
   list, so there would be nothing to update.

## If the private key leaks

Make a new key (it becomes `k2`), remove the old one from `data/update-source.json`, and release a
new version of Store Scan. Copies already installed trust the old key until they are updated.
