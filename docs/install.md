# Installing Store Scan for the team

Store Scan isn't in the Chrome Web Store yet. You install it from a ZIP, which takes a few minutes.
You need Chrome 142 or newer (`chrome://settings/help` shows yours).

## The first time

1. **Get the ZIP** of the newest version, `store-scan-<version>.zip`.
2. **Check that it is the real one.** The result must be the SHA-256 that
   [CHANGELOG.md](../CHANGELOG.md) gives for that version. Capital letters don't matter.

   ```powershell
   Get-FileHash "$env:USERPROFILE\Downloads\store-scan-1.0.0.zip"
   ```

3. **Unzip it** into a folder that can stay there, for example `Documents\Store Scan`. Chrome uses
   the files in that folder each time it starts.
4. Open `chrome://extensions` and switch on **Developer mode** at the top right. Leave it on: Chrome
   switches off extensions from a folder when it is off.
5. Press **Load unpacked** and choose the folder.
6. Click the puzzle piece in Chrome's toolbar and pin Store Scan.

## Updating

**Reload, never Remove.** Removing Store Scan deletes your history and settings.

1. In Store Scan, open "History" and press **Save a backup**. It is only for safety.
2. Check the new ZIP's hash, as above.
3. **Empty the folder** Store Scan is in, so that no old file stays behind. Keep the folder itself.
4. Unzip the new version into the same folder.
5. Open `chrome://extensions` and press the **Reload** arrow on Store Scan's card.

Your history and settings are still there. A paused job can be resumed.

## Good to know

- **Going back to an older version** works unless the changelog says "No going back to an older version
  without a history export". The older version then tells you which version it needs, and deletes
  nothing.
- **Another computer:** "Save a backup" and "Import a backup" move the history. "Move your settings" in
  Settings moves the settings.
- **Everyone has the same extension ID,** `kjkphjoblogmhmifkiocdfffjiajlhjf`, so moving the folder keeps
  your data: load it again from the new place, without pressing Remove.
