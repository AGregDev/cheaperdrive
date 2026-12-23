# Set up and run your copy

These guides are for the family owner: the person who deploys cheaperdrive to their own Cloudflare account. Follow them in this order. Each step says what you should see, so you always know whether it worked.

| #   | Guide                                                    | Done when                                                                        |
| --- | -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1   | [Deploy](../../README.md#deploy) (in the README)         | `<address>/api/health` shows `{"status":"ok"}`                                   |
| 2   | [Set up Cloudflare Access](access.md), steps 1 and 2     | `<address>` asks for sign-in, `<address>/s/test` does not                        |
| 3   | [Set up Cloudflare Access](access.md), steps 3 and 4     | You are signed in and the line under your name says **Owner**                    |
| 4   | [Set up Cloudflare Access](access.md), step 4, last item | Your family can sign in, each with their own home folder                         |
| 5   | [Choose where files are kept](storage.md), optional      | The Storage page names your bucket and no longer mentions moving files           |
| 6   | [Connect a PC](pc.md), optional                          | The PC is on the **PCs** page                                                    |
| 7   | [Update your copy](update.md), whenever there is news    | `<address>/s/test` shows `{"error":{"code":"not_found","message":"Not found."}}` |

Once set up, everyone in the family can follow [Use cheaperdrive](use.md): folders, uploads, downloads and what each message means.

`<address>` is your cheaperdrive address, such as `https://cheaperdrive-family.yourname.workers.dev`.

Using an AI assistant to help you? Point it at this repository and ask it to read [AGENTS.md](../../AGENTS.md) first. That file tells it how to walk you through these guides safely.

## Where am I?

Open these in a private browser window, so you are not signed in already.

| What you see                                                        | What it means                                                           | What to do                                                                                                         |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `<address>` opens cheaperdrive with no sign-in page                 | Access is not set up yet                                                | [Access guide](access.md), step 1                                                                                  |
| A "Sign in to Cloudflare" page with a password box                  | Only Cloudflare account sign-in is on; your family cannot use it        | [Access guide](access.md): add One-time PIN (Before you start) and turn it on for the application (step 1, item 6) |
| `<address>/s/test` asks you to sign in                              | The share-link application is missing or wrong                          | [Access guide](access.md), step 2                                                                                  |
| `<address>/s/test` shows a plain `404 Not Found`                    | Your copy is an old version, from before sign-in was added              | [Update your copy](update.md)                                                                                      |
| After sign-in, cheaperdrive says "Access is not set up"             | `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is missing, a placeholder or wrong | [Access guide](access.md), step 3                                                                                  |
| The same, right after an update                                     | The update deleted values saved as **Text** instead of **Secret**       | [Access guide](access.md), step 3: add both again as **Secret**                                                    |
| After sign-in, your own account says **Member** under your name     | Someone else signed in first and became the owner                       | [Access guide](access.md#if-the-wrong-person-became-the-owner)                                                     |
| After sign-in, "Your account is turned off"                         | The owner turned this account off                                       | Ask the owner                                                                                                      |
| After sign-in, "Folder not found"                                   | The link points to a folder that does not exist or is not yours         | Select **Go to your home folder**                                                                                  |
| An upload says "Failed: …" or "Not enough space…"                   | See [Use cheaperdrive](use.md#if-something-looks-wrong)                 | Usually **Retry**                                                                                                  |
| "The storage bucket cannot be reached right now."                   | The bucket's key was deleted, ran out or cannot be read                 | [Storage guide](storage.md#replace-a-key)                                                                          |
| After sign-in, "Something went wrong"                               | An unexpected error, or cheaperdrive could not be reached               | Select **Try again**. If it stays, [open an issue](https://github.com/AGregDev/cheaperdrive/issues)                |
| The Cloudflare build failed after an update                         | Usually a line in the wrong place in `wrangler.jsonc`                   | [Update your copy](update.md#if-the-build-fails)                                                                   |
| The Deploy form says "You must reinstall the Cloudflare GitHub App" | The GitHub app cannot create the new repository                         | [README](../../README.md#deploy), the paragraph below the form table                                               |

If you see something not listed here, [open an issue](https://github.com/AGregDev/cheaperdrive/issues). Remove any secrets or email addresses from screenshots and messages first.
