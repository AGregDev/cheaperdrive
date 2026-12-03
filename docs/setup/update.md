# Update your copy

The Deploy button made a copy of cheaperdrive in your GitHub account. That copy does not update itself. When cheaperdrive gets new features or a security fix, you bring the changes into your copy and push them. Cloudflare then builds and deploys the new version for you, including any database changes.

This guide needs a terminal and [Git](https://git-scm.com/downloads). The commands work as written in PowerShell on Windows and in the Terminal on macOS and Linux. The first update takes about 15 minutes; later ones take a few.

See what changed before you update: [cheaperdrive's history](https://github.com/AGregDev/cheaperdrive/commits/main).

## What an update keeps

- Your files, your database and your bucket.
- The settings you entered in the dashboard: `MASTER_KEY`, `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are Worker secrets, and an update never changes them.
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

   Git reports many lines like `CONFLICT (add/add)` and "Automatic merge failed". That is expected the first time, because the two histories are not linked yet.

3. Take cheaperdrive's version of every file:

   ```sh
   git checkout --theirs -- .
   ```

4. Put your three lines back into `wrangler.jsonc`. First show your old file and keep it on screen:

   ```sh
   git show HEAD:wrangler.jsonc
   ```

   Then open `wrangler.jsonc` in a text editor and make three changes:
   - Change `"name": "cheaperdrive",` to your old name, for example `"name": "cheaperdrive-family",`.
   - Below `"migrations_dir": "apps/worker/migrations",` add your old `database_id` line, for example `"database_id": "0a1b2c3d-…",`.
   - Below `"bucket_name": "cheaperdrive-files",` add your old `preview_bucket_name` line, if your old file has one.

   Save the file. Check that it differs from cheaperdrive only in those lines:

   ```sh
   git diff upstream/main --stat
   git diff upstream/main -- wrangler.jsonc
   ```

   The first command must list only `wrangler.jsonc`. The second must show only your `name`, `database_id` and `preview_bucket_name` lines.

5. Save the update and send it to GitHub:

   ```sh
   git add -A
   git commit -m "chore: update cheaperdrive"
   git push
   ```

6. Cloudflare builds and deploys the new version, which takes a few minutes. You can follow it on your Worker's page under **Workers & Pages**. <!-- verify label in live check -->

7. Open `<your address>/api/health` and sign in. It shows `{"status":"ok"}`.

Keep the folder: later updates start from it.

## Later updates

In the folder of your copy:

```sh
git pull
git fetch upstream
git merge upstream/main -m "chore: update cheaperdrive"
git push
```

Usually Git merges everything by itself and keeps your three lines. If it reports a conflict in `wrangler.jsonc`, open the file, keep your own `name`, `database_id` and `preview_bucket_name`, and take everything else from cheaperdrive. Delete the conflict markers (`<<<<<<<`, `=======` and `>>>>>>>`), then:

```sh
git add wrangler.jsonc
git commit -m "chore: update cheaperdrive"
git push
```

## If the build fails

The build runs on Cloudflare after each push. If it fails, your old version keeps running. Open the failed build on your Worker's page to see the error, and [open an issue](https://github.com/AGregDev/cheaperdrive/issues) with the error message. Remove any secrets or email addresses from it first.
