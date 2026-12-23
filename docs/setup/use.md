# Use cheaperdrive

This guide is for everyone in the family. It covers what this version can do: folders, uploads, downloads, renaming, moving, the trash and share links. Your owner must have finished [Set up Cloudflare Access](access.md) first.

## Sign in

1. Open your family's cheaperdrive address.
2. Cloudflare Access asks for your email. Enter it, then type the code that Access emails you.
3. cheaperdrive opens your home folder. Its name is the page heading. Top right, your name sits over your role (**Owner** or **Member**), beside a round button with your initials. That button opens a menu: at its top your name, email and role, then **Theme**, which chooses System, Light or Dark for this device, **Shared links** (see [below](#share-a-file-or-folder)), **PCs** (see [Connect a PC](pc.md)), **Trash** (see [below](#delete-and-restore)), and **Sign out**, which signs you out.

Your home folder is private inside the app: other family members cannot open it. The owner runs the Cloudflare account, the database and the storage bucket, so the owner can read every file outside the app. cheaperdrive is not end-to-end encrypted.

## Make a folder

1. Open the folder that should contain it.
2. Select **New folder**.
3. Type the name in **Folder name** and select **Create**.

Names follow a few rules:

- A name cannot be empty, `.` or `..`, cannot contain `/`, and can be at most 255 bytes long (about 255 Latin letters, fewer for other scripts).
- Names ignore upper and lower case: `Photos` and `photos` count as the same name, so one folder cannot hold both. The same goes for a file and a folder with the same name.
- Invisible control characters and text-direction marks are not allowed.

The breadcrumbs above the heading show where you are. Select any part of them to go back up.

## Upload files

1. Open the folder the files should go to.
2. Select **Upload files** and pick one or more files. You can also drag files onto the folder.
3. The **Uploads** list shows each file with its progress, for example `12 MB of 40 MB`, and its status: **Waiting**, **Uploading**, **Finishing**, then **Done**.

Good to know:

- **Keep the page open** until every file says **Done**. Closing or reloading the page stops the uploads; your browser warns you first.
- **Big files are fine.** One file can be up to about 928 GiB. Files go up in parts, so a dropped connection only repeats the part that was in flight. cheaperdrive retries a failed part by itself a few times.
- **If a file says Failed**, select **Retry**. It carries on from the parts that already arrived. Select **Cancel** instead to give up; that also frees the space the upload held. While a file has a failed upload, your browser also warns you before you close the page, because the upload still holds that space.
- **Cancel goes away while a file is being saved.** Once cheaperdrive starts saving a finished file, it can no longer be cancelled. If saving fails at that point, **Retry** finds out whether the file was stored and finishes it without sending it again.
- **Folders cannot be uploaded yet.** Dragging a folder skips it, and the page says so. Make the folder with **New folder**, then upload its files into it. If some dropped items cannot be read, the page says `Some dropped items could not be read and were left out.`
- **Storage quota.** If the owner gave you a quota, a file that would go over it fails with `Not enough space: this file would go over your storage quota.`

### When a name is taken

If the folder already has a file or folder with the same name, cheaperdrive asks before doing anything. The dialog **Name already taken** says `“<name>” already exists in this folder.`

- **Keep both** uploads the new file with a number added, such as `photo (2).jpg`. The list then says `Saved as photo (2).jpg`.
- **Skip** does not upload that file.
- Tick **Do this for the other files too** to give the same answer for the rest of the files you picked together.

Replacing a file with a new version comes in a later version.

## Download a file

Select **Download** next to the file. Your browser saves it under its name.

## Rename or move

Each file and folder has a **…** button at the end of its row. It opens a menu with **Share**, **Rename**, **Move** and **Move to trash**.

To rename, select **Rename**, type the new name and select **Rename** again.

To move:

1. Select **Move** in the menu.
2. Open the folder it should go to. **Up to …** goes back up.
3. Select **Move here**.

If the new folder already has something with that name, cheaperdrive asks. **Keep both** moves it with a number after the name, such as `photo (2).jpg`. **Skip** leaves it where it is.

To move or delete several things at once, tick the boxes at the start of their rows. A bar at the bottom shows how many are selected, with **Move** and **Move to trash**. **Select all** ticks everything the page shows, up to 100 at once.

A folder cannot go into itself, and your home folder cannot be renamed, moved or deleted.

## Delete and restore

Select **Move to trash** in the menu of a file or folder, or in the bar for ticked rows. A message with **Undo** appears for a few seconds.

To get something back later, open the account menu, select **Trash**, then **Restore** next to it. It goes back to the folder it came from. If that folder is gone or in the trash too, it goes to your home folder. If its name is taken there, it gets a number.

Good to know:

- **Things stay in the trash for 30 days.** Then cheaperdrive deletes them for good. The page shows the date for each one.
- **Delete** and **Empty trash** on that page delete at once, after asking. Nobody can bring those files back, not even the owner.
- **A folder goes with everything in it** and shows as one line in the trash.
- **Share links to something in the trash stop working**, and work again after you restore it. They stay in the **Shared links** list meanwhile.
- **The trash counts against your storage quota.** After you delete for good, a few files free their space at once. A folder with thousands of files can take some days.

## Share a file or folder

A share link lets somebody without an account open one file or folder.

1. Open the **…** menu at the end of the file's or folder's row and select **Share**.
2. Under **How long the link works**, choose **7 days**, **30 days**, **90 days** or **Until someone turns it off**.
3. Select **Create link**, then **Copy link**, and send the link to whoever should have it. cheaperdrive does not show it again, so copy it before you select **Done**. If you lose it, make a new one.

Good to know:

- **Anyone who has the link can use it.** It needs no sign-in, so it also works for people it is passed on to.
- **A folder link opens everything in the folder**, with the folders inside it and whatever you add later. Visitors can look and download. They cannot change or add anything, and they do not see the folders around it.
- **Files download one at a time.** A whole folder cannot be downloaded at once yet.
- **Your home folder itself cannot be shared.** Share a folder inside it.

To stop sharing, open the account menu, select **Shared links**, then **Turn off** next to the link, and **Turn off** again to confirm. The link stops working at once for everyone, and cannot be turned on again. The page lists the links you have made that still work, how long each one works, and when it was last opened (to the hour). The owner sees everyone's links and can turn them off.

## Not in this version yet

Older versions, previews, search, folders shared between family members and folder uploads come in later versions. So does resuming an upload after you close the page.

## If something looks wrong

| What you see                                                      | What to do                                                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Folder not found**                                              | The link points to a folder that does not exist or that you cannot open. Select **Go to your home folder**.                                                         |
| **Folder not loaded**                                             | Your connection dropped or the service had a problem. Select **Try again**.                                                                                         |
| An upload says `Failed: The connection to cheaperdrive was lost.` | Check your connection, then select **Retry**.                                                                                                                       |
| An upload says `Failed: Something went wrong.`                    | Select **Retry**. If it keeps failing, tell your owner.                                                                                                             |
| An upload says `Failed: This upload is no longer active.`         | The upload was cancelled or waited too long (6 days). Select **Retry** to start it again.                                                                           |
| `Not enough space: this file would go over your storage quota.`   | Free some space or ask your owner for a bigger quota.                                                                                                               |
| **This link does not work**                                       | The share link has expired or was turned off, or it was not copied completely. Ask for a new one. If you were inside a shared folder, open the original link again. |
| A share link asks for a sign-in                                   | Tell your owner: [step 2 of the Access guide](access.md#step-2-let-share-links-through) is missing.                                                                 |
| Any other sign-in or error screen                                 | Your owner can look it up in [Where am I?](README.md#where-am-i).                                                                                                   |
