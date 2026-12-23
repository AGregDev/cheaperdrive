# Update your copy

The Deploy button made a copy of cheaperdrive in your GitHub account. That copy does not update itself. When cheaperdrive gets new features or a security fix, you bring the changes into your copy and push them. Cloudflare then builds and deploys the new version for you, including any database changes.

This guide needs a terminal and [Git](https://git-scm.com/downloads). The commands work as written in PowerShell on Windows and in the Terminal on macOS and Linux. The first update takes about 15 minutes; later ones take a few.

See what changed before you update: [cheaperdrive's history](https://github.com/AGregDev/cheaperdrive/commits/main).

## What an update keeps

- Your files, your database and your bucket.
- The settings you entered in the dashboard: `MASTER_KEY`, `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. Saved with the type **Secret**, an update never changes them. Before your first update, check under your Worker's **Settings** > **Variables and Secrets** that all three show **Secret**: an update to a version from before December 2026 deletes any value saved as **Text**.
- Three lines that the Deploy button wrote into your copy's `wrangler.jsonc`. They point each deploy at your own Worker and database, so the update must keep them:
  - `"name"`: your Worker's name, such as `cheaperdrive-family`;
  - `"database_id"`: the ID of your D1 database;
  - `"preview_bucket_name"`: the bucket name again, if your file has it.

Nothing changes on Cloudflare until you push. If anything goes wrong before then, delete the folder and start again.

## First update

Your copy starts as a single commit made by Cloudflare, with no link to cheaperdrive's history. The first update makes that link, so it has a few more steps than later updates.

1. Open a terminal in the folder where you keep projects. Download your copy and connect it to cheaperdrive. Replace `<your account>` and `<your copy>` with your GitHub account and your copy's name (the project name from the Deploy form):

   ```sh
   git clone https://github.com/<your account>/<your copy>.git
   cd <your copy>
   git remote add upstream https://github.com/AGregDev/cheaperdrive.git
   git fetch upstream
   ```

   Your copy is private, so Git may ask you to sign in to GitHub.

2. Bring in cheaperdrive's changes:

   ```sh
   git merge upstream/main --allow-unrelated-histories
   ```

   Git reports many lines like `CONFLICT (add/add)` and "Automatic merge failed". That is expected the first time, because the two histories are not linked yet. On Windows you may also see `LF will be replaced by CRLF` warnings; they are harmless.

3. Take cheaperdrive's version of every file:

   ```sh
   git checkout --theirs -- .
   ```

4. Put your three lines back into `wrangler.jsonc`. First show your old file and keep it on screen:

   ```sh
   git show HEAD:wrangler.jsonc
   ```

   Then open `wrangler.jsonc` in a text editor (on Windows: `notepad wrangler.jsonc`) and make three changes. Copy the values from your old file; keep the comma at the end of each line.
   - Near the top, change `"name": "cheaperdrive",` to your old name, for example `"name": "cheaperdrive-family",`.
   - In the `d1_databases` block, add your old `database_id` line below `"migrations_dir"`.
   - In the `r2_buckets` block, add your old `preview_bucket_name` line below `"bucket_name"`, if your old file has one.

   The two blocks must end up like this, with your own ID. `database_id` belongs in `d1_databases`, never in `r2_buckets`:

   ```jsonc
     "d1_databases": [
       {
         "binding": "DB",
         "database_name": "cheaperdrive",
         "migrations_dir": "apps/worker/migrations",
         "database_id": "<your database ID>",
       },
     ],
     "r2_buckets": [
       {
         "binding": "BUCKET",
         "bucket_name": "cheaperdrive-files",
         "preview_bucket_name": "cheaperdrive-files",
       },
     ],
   ```

   If your old file has a different `database_name` or `bucket_name` (you changed the names in the Deploy form), keep your own names too.

   Save the file. Check that it differs from cheaperdrive only in those lines:

   ```sh
   git diff upstream/main --stat
   git diff upstream/main -- wrangler.jsonc
   ```

   The first command must list only `wrangler.jsonc`. The second must show only your `name`, `database_id` and `preview_bucket_name` lines, and the `database_id` line must sit right below `"migrations_dir"`. If anything else shows up, fix it before you go on.

5. Save the update and send it to GitHub:

   ```sh
   git add -A
   git commit -m "chore: update cheaperdrive"
   git push
   ```

6. Cloudflare builds and deploys the new version, which takes a few minutes. You can follow it on your Worker's page under **Workers & Pages**. <!-- verify label in live check -->

7. Check that the new version runs. Open `<your address>/s/test` in a private browser window. It needs no sign-in and shows `{"error":{"code":"not_found","message":"Not found."}}`. If it shows a plain `404 Not Found`, the old version still runs: wait a few minutes and try again, or look for a failed build (see [If the build fails](#if-the-build-fails)).
8. Open `<your address>/api/health` and sign in. It shows `{"status":"ok"}`.

Keep the folder: later updates start from it.

## Later updates

1. In the folder of your copy, bring in cheaperdrive's changes:

   ```sh
   git pull
   git fetch upstream
   git merge upstream/main -m "chore: update cheaperdrive"
   ```

   Usually Git merges everything by itself and keeps your three lines.

2. If Git reports a conflict in `wrangler.jsonc`, open the file, keep your own `name`, `database_id` and `preview_bucket_name`, and take everything else from cheaperdrive. Delete the conflict markers (`<<<<<<<`, `=======` and `>>>>>>>`), then:

   ```sh
   git add wrangler.jsonc
   git commit -m "chore: update cheaperdrive"
   ```

3. Check that your copy differs from cheaperdrive only in your three lines:

   ```sh
   git diff upstream/main --stat
   ```

   It must list only `wrangler.jsonc`.

4. Send it to GitHub, then do checks 7 and 8 of the first update:

   ```sh
   git push
   ```

## If the build fails

The build runs on Cloudflare after each push. If it fails, your old version keeps running. Open the failed build on your Worker's page to see the error.

The most common cause is a line in the wrong place in `wrangler.jsonc`. Compare yours with the blocks in step 4 of the first update, fix it, then commit and push again:

```sh
git add wrangler.jsonc
git commit -m "fix: wrangler.jsonc after update"
git push
```

If that does not help, [open an issue](https://github.com/AGregDev/cheaperdrive/issues) with the error message. Remove any secrets or email addresses from it first.

## If cheaperdrive says "Access is not set up" after an update

The update deleted `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD`, because they were saved as **Text** instead of **Secret**. Add them again as **Secret**, as in [step 3 of the Access guide](access.md#step-3-tell-cheaperdrive-about-your-access-setup), then reload cheaperdrive. If `MASTER_KEY` is gone too, add it as **Secret** with a new value made as in the [README](../../README.md#deploy). If your files are in a bucket you connected yourself, such as Backblaze B2, they do not open until you enter that bucket's key again on the Storage page: cheaperdrive locks the saved key with `MASTER_KEY`, so a new value cannot open it. Nothing is lost. With the R2 bucket that came with your copy there is nothing more to do.
