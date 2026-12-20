# LinkedIn Disable Email Notifications

A browser console script that automatically goes through your LinkedIn notification settings and turns off **Email** notifications while keeping **Push**, **In-app**, and **SMS** alerts unchanged.

## How to Use

1. Sign in to LinkedIn and open your **Notifications** settings:
   `https://www.linkedin.com/mypreferences/d/categories/notifications/`
   *(You can also run it directly from a specific category or subcategory page.)*

2. Open your browser's Developer Tools:

   * **Windows / Linux:** `F12` or `Ctrl + Shift + I`

   * **Mac:** `Cmd + Option + I`

3. Click the **Console** tab.
   *(If Chrome or Edge blocks pasting, type `allow pasting` and press **Enter** first.)*

4. Copy the entire contents of `script.js`, paste it into the Console, and press **Enter**.

5. Let it finish navigating through your settings. It turns off matching Email toggles automatically and prints a summary table at the bottom.
   *(If you want to preview changes without turning anything off first, change `const DRY_RUN = false;` to `const DRY_RUN = true;` near the top of the script before running it.)*

## Stopping Mid-Run

If you need to stop the script while it's running, type this into the Console and press **Enter**:

```js
window.__STOP_LI = true
```

## Optional Settings

You can adjust these at the top of the script before pasting:

* `DRY_RUN` (`false` / `true`): Turns toggles off when `false` (default); preview only when `true`.

* `ONLY_CATEGORIES` (`[]`): Limit the run to specific categories, e.g. `['Network catch-up updates']`. Leave empty to check everything.

* `SKIP_NON_EMAIL_SUBTITLES` (`true` / `false`): Skip rows that only show Push/In-app/SMS on the overview screen. Set to `false` to open every row anyway.

## Notes

* Combined toggles (if an option controls multiple channels at once) are left alone and flagged in the Console for manual review.

* Keep the browser tab open and focused while the script navigates between settings pages.

* Unofficial tool; not affiliated with LinkedIn.
