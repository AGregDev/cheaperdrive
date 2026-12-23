# Choose where files are kept

A new copy of cheaperdrive keeps files in Cloudflare R2, in the bucket the Deploy button made. That needs no setup, and you can stay on it. If your family stores more than about 200 GB, Backblaze B2 costs less: see [What it costs](../../README.md#what-it-costs).

This guide is for the owner. It connects a Backblaze B2 bucket, or a bucket at another S3-compatible service, and moves your files there. It takes about 10 minutes, and then cheaperdrive moves the files by itself.

Your new provider can read the files you keep there, as Cloudflare can today. cheaperdrive is not end-to-end encrypted.

## Before you start

- You are signed in to cheaperdrive and the line under your name says **Owner**.
- Your copy is up to date. If the account menu (the round button with your initials) has no **Storage** item, [update your copy](update.md) first.
- Your Worker has a `MASTER_KEY`. You pasted it into the Deploy form. cheaperdrive encrypts your bucket's key with it. If the Storage page says it is missing, see [MASTER_KEY is missing](#master_key-is-missing).

## Connect Backblaze B2

### Step 1. Create the bucket

1. Sign in at [backblaze.com](https://www.backblaze.com), or create an account there. Your account's region decides where your files are, and you choose it when you create the account.
2. On the left, under **B2 Cloud Storage**, select **Buckets**, then **Create a Bucket**.
3. Enter a name. Bucket names are shared by all Backblaze customers, so `family-files` is probably taken; add something of your own.
4. Select **Private**.
5. Leave Object Lock off. With it on, cheaperdrive could not delete files.
6. Select **Create a Bucket**.
7. Copy the bucket's **Endpoint**. It looks like `s3.us-west-004.backblazeb2.com`, and it also stays on the **Buckets** page.

### Step 2. Stop deleted files from using space

Backblaze keeps old versions of a file even after cheaperdrive deletes it, and you pay for them. Turn that off for this bucket:

1. On the **Buckets** page, find your bucket and open **Lifecycle Settings**. <!-- verify label in live check -->
2. Choose **Keep only the last version of the file** and save.

Backblaze now removes a deleted file about a day later.

### Step 3. Create a key for this bucket

1. On the left, select **Application Keys**, then **Add a New Application Key**. Do not use the master application key at the top of the page: it does not work here, and it opens your whole Backblaze account.
2. Enter a name, such as `cheaperdrive`.
3. Under **Allow Access to Bucket(s)**, choose the bucket from step 1, not all buckets.
4. Choose **Read and Write**.
5. Leave the file name prefix and the duration empty. A key with a duration stops working when it runs out, and your files with it.
6. Select **Create New Key**.

Backblaze shows a **keyID** and an **applicationKey**. It shows the applicationKey only once, so keep the page open until step 4 is done. Never paste this key into a chat or an email: it opens every file in the bucket.

### Step 4. Connect it to cheaperdrive

1. In cheaperdrive, open the account menu and select **Storage**.
2. Choose **Backblaze B2**. Fill in **Endpoint**, **Bucket name**, **keyID** and **applicationKey**.
3. Select **Test connection**. You should see "The connection works. Nothing has been saved yet." If not, see [If the test fails](#if-the-test-fails).
4. Select **Save**, then **Move files**.

The page now says "Backblaze B2, in the bucket" with your bucket's name. If you had files already, it also says how many are still moving.

## Connect another S3-compatible service

You need a private bucket, its endpoint, its region, and a key that may read, write and delete files in it. The names differ between providers; look for "S3 credentials" or "access keys" in your provider's help.

Then follow step 4, but choose **Another S3-compatible service** and fill in the region as well.

If your provider keeps old versions of files, turn that off or set a rule that removes them. If it can lock files against deletion, leave that off.

We test cheaperdrive with a local S3 server ([Garage](https://garagehq.deuxfleurs.fr)). Services differ, so run **Test connection** and watch the first uploads.

## While files move

- New files go to the new bucket at once. The others follow in the background, up to 20 a minute. 10,000 photos take at least 8 hours, and large videos take longer.
- Everyone can keep using cheaperdrive, and you can close the page.
- After the last file has moved, the old copies stay in the previous bucket for 7 days. Then cheaperdrive deletes them. Until then you pay for both.
- Do not delete the previous bucket or its key until the Storage page no longer mentions old copies.
- You can switch back at any time: choose the previous storage and save. For a bucket other than R2 you enter its key again. Files that still have a copy there are not copied again.

If the page says some files could not be copied yet, cheaperdrive tries them again by itself, at first after a minute and later after a few hours. If the message stays for a day, check that the keys of both buckets still work.

## Replace a key

Create a new key as in step 3. On the Storage page, enter it with the same endpoint and bucket, then select **Save**. No files move. Delete the old key at your provider afterwards.

## MASTER_KEY is missing

The Storage page says so when the secret is not set, or is not 32 random bytes in base64.

1. Generate a key as the [README](../../README.md#deploy) shows, and keep it in your password manager.
2. In the Cloudflare dashboard, open your Worker, then **Settings** > **Variables and Secrets**.
3. Add `MASTER_KEY` with the type **Secret**, paste the key and deploy.
4. Reload the Storage page. The message is gone.

If you replace a `MASTER_KEY` that was already in use, cheaperdrive can no longer read the bucket key it saved, and files in that bucket do not open. Nothing is lost: enter the bucket's key again on the Storage page. If a move is running, wait until the old copies are gone before you replace it.

## If the test fails

| Message                                                            | What to do                                                                                |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| The endpoint did not answer.                                       | Copy the endpoint again. It has no bucket name in it.                                     |
| There is no bucket with this name at this endpoint.                | Check the spelling, and that the endpoint is this bucket's.                               |
| The service does not know this key ID.                             | Copy the keyID again. The master application key does not work.                           |
| The secret key does not belong to this key ID.                     | The applicationKey is wrong or cut off. If you no longer have it, create a new key.       |
| The key may not read, write and delete files in this bucket.       | Create a key with **Read and Write** for this bucket.                                     |
| The region does not match this endpoint.                           | Use the region your provider shows for the bucket.                                        |
| The bucket that holds your files now cannot be reached.            | Save a working key for the bucket in use first. cheaperdrive must reach it to move files. |
| This is a bucket cheaperdrive already uses, under another address. | It is the bucket in use now, under another address. Nothing needs to move.                |

If you see something else, [open an issue](https://github.com/AGregDev/cheaperdrive/issues). Leave out keys and email addresses.
