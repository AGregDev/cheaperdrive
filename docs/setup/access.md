# Set up Cloudflare Access

This guide is for the family owner: the person who deployed cheaperdrive. It takes about 20 minutes. You only do it once.

## What Access does

cheaperdrive has no passwords of its own. Cloudflare Access sits in front of your cheaperdrive address and asks each person to sign in. Only the email addresses you allow get through. cheaperdrive then checks Access's signed sign-in token on every request.

Until you finish this guide, your address is public. Anyone who finds it sees only the app shell with the message "Access is not set up", and the health check. cheaperdrive refuses every other request until then.

You will make two Access applications:

- one that asks for sign-in on your whole cheaperdrive address;
- one that lets share links (under `/s/`) through without sign-in, so people outside the family can open what you share. Sharing comes in a later version, but set it up now.

## Before you start

- **A Cloudflare Zero Trust organization on the Free plan.** In the Cloudflare dashboard, select **Zero Trust**. The first time, it shows a welcome page: select **Get started**, pick a team name, and under **Choose a plan** select **Select plan** on **Zero Trust Free**. The Free plan covers up to 50 people; above that, Cloudflare charges $7 per seat per month (prices checked on 2026-12-03). Cloudflare may ask for a payment method even for the Free plan. ([Create a Zero Trust organization](https://developers.cloudflare.com/cloudflare-one/setup/))
- **Sign-in with an email code.** Out of the box, Access offers only one login method, **Cloudflare**: signing in with a Cloudflare account, which your family does not have. Go to **Zero Trust** > **Integrations** > **Identity providers**, add **One-time PIN**, and save it. Access then emails each person a code when they sign in. <!-- verify label in live check --> ([Identity providers](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/))
- **An up-to-date copy.** Open `<address>/s/test`.
  - `{"error":{"code":"not_found","message":"Not found."}}` means your copy is up to date.
  - A plain `404 Not Found` means your copy is from before sign-in was added and does not check sign-ins yet. [Update your copy](update.md) before step 3. You can do steps 1 and 2 first.
  - If it asks you to sign in, you have done step 1 but not step 2. Check again after step 2.
- **Your cheaperdrive address.** This is the address the Deploy button gave you, such as `https://cheaperdrive.yourname.workers.dev`, or your own custom domain. Below it is written as `<address>`, and the part without `https://` as `<hostname>`.

Use one address for your family. If you want both the `workers.dev` address and a custom domain, add both hostnames to each of the two applications below.

## Step 1: Ask for sign-in on the whole address

1. In the Cloudflare dashboard, go to **Zero Trust** > **Access controls** > **Applications**.
2. Select **Create new application** and choose a self-hosted application. The page that opens is called **Create new self-hosted application**.
3. Under **Destinations** > **Public hostnames**, fill in your address and leave **Path** empty, so the application covers the whole address:
   - **Subdomain:** your project name, such as `cheaperdrive`.
   - **Domain:** pick `<your subdomain>.workers.dev`, or your custom domain, from the list.
   - Or select **Switch to custom input** and type the full `<hostname>` in the one box.
4. Leave the rest of **Destinations** alone. Do not use **Add Workers**: this guide protects the hostname instead, so that the share-link application in step 2 can work. Leave **Allow access through browser-based RDP, SSH, or VNC sessions** off.
5. Under **Access policies**, select **Create new policy**. In the dialog:
   - **Policy Name:** `Family`.
   - **Action:** **Allow**.
   - **Policy session duration:** keep the default.
   - Under **Include**, choose **Emails** and enter **only your own email address**.
   - Select **Save policy**. Back on the application page, check that `Family` is listed under **Access policies**. If it is not, pick it from **Add current policies**.
6. Under **Authentication**, on the **Identity** tab, turn on **One-time PIN**. You can add others, such as Google, later. <!-- verify label in live check -->
7. If the page has a name field, enter `cheaperdrive`. Then save the application. <!-- verify label in live check -->

Only your email goes in the policy for now. **The first person who signs in becomes the owner of cheaperdrive.** The owner manages storage, quotas and family accounts, so that must be you.

Docs: [Add a self-hosted application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/), [Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/), [Protect a `workers.dev` hostname](https://developers.cloudflare.com/workers/configuration/cloudflare-access/).

## Step 2: Let share links through

1. In **Zero Trust** > **Access controls** > **Applications**, select **Create new application** again and choose a self-hosted application.
2. Under **Destinations** > **Public hostnames**, fill in **Subdomain** and **Domain** as in step 1, and in **Path** enter `s/*`. Use this formatted input, not the custom input: only the formatted input has the **Path** box.
3. Under **Access policies**, select **Create new policy**:
   - **Policy Name:** `Share links`.
   - **Action:** **Bypass**.
   - Under **Include**, choose **Everyone**.
   - Select **Save policy**, and check that `Share links` is listed under **Access policies**.
4. Leave **Authentication** as it is. A Bypass application never asks anyone to sign in.
5. If the page has a name field, enter `cheaperdrive share links`. Then save the application.

Checked on a `workers.dev` address on 2026-12-03: `/s/test` and `/s/a/b` opened without sign-in, while `/`, `/s`, `/sx` and `/api/health` still asked for it.

Why this works: when two applications cover the same address, the one with the more specific path wins. So `<address>/s/...` follows this application and skips sign-in, and everything else still asks for sign-in. `/s/*` does not cover the bare `/s` address, only what comes after `/s/`.

Bypass turns off Access for those addresses, and Access does not log them. cheaperdrive checks every share link itself.

Docs: [Application paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/), [Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/).

## Step 3: Tell cheaperdrive about your Access setup

cheaperdrive needs two values to check sign-ins: your team domain and the application's Audience (AUD) tag.

1. Find your **team domain**. Go to **Zero Trust** > **Settings**. Under **Team domain**, the **Full domain** reads `<your team name>.cloudflareaccess.com`. Your team domain is that with `https://` in front.
2. Find the **AUD tag**. Go to **Zero Trust** > **Access controls** > **Applications**, select **Edit** on the `cheaperdrive` application from step 1 (not the share links one), and under **Additional settings** copy the **Application Audience (AUD) Tag**. <!-- verify label in live check -->
   - Use only the AUD tag of this application. An AUD tag from another Access application would let everyone that application allows sign in to cheaperdrive, and the first of them would become the owner.
3. Go to **Workers & Pages**, select your cheaperdrive Worker, then **Settings**. <!-- verify label in live check -->
4. Under **Variables and Secrets**, the Deploy form already created `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` with placeholder values. Set them, each with the **Type** **Secret**: <!-- verify label in live check -->
   - `ACCESS_TEAM_DOMAIN`: your team domain, with `https://` and without a slash at the end.
   - `ACCESS_AUD`: the AUD tag.

   If a name is missing, add it with **Add**. If its **Type** shows **Text**, delete it and add it again as **Secret**. <!-- verify label in live check -->

5. Select **Deploy** to save. <!-- verify label in live check -->

Until both values are set, cheaperdrive shows "Access is not set up" and refuses every request. Saved as secrets, they survive every update of your copy. Before December 2026, an update deleted any of them saved as **Text**; if your copy says "Access is not set up" after an update, add them again as **Secret**.

Docs: [Find the AUD tag](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/), [Worker secrets in the dashboard](https://developers.cloudflare.com/workers/configuration/secrets/).

## Step 4: Sign in as the owner, then add your family

1. Open `<address>`. Access asks you to sign in. Enter your own email, then the code Access emails you.
2. cheaperdrive shows your name top right, beside the round button with your initials. Check that the line under your name says **Owner**. The button's menu also shows the email you signed in with.
3. If it says **Member**, someone else signed in first. Stop here and follow [If the wrong person became the owner](#if-the-wrong-person-became-the-owner).
4. Only now, add your family. Open the `cheaperdrive` application from step 1, edit the `Family` policy, and add each family member's email to the **Emails** rule. <!-- verify label in live check -->

**Before your family moves in, tell them this plainly: as the owner, you can read every family member's files.** Their home folders are private inside the app, but you control the Cloudflare account, the database and the storage bucket. Your storage provider and Cloudflare can read the files too; cheaperdrive is not end-to-end encrypted.

Each family member gets their own home folder the first time they sign in.

## Check that it worked

Use a new private browser window for each check, so you are not signed in already.

1. Open `<address>`. Access's sign-in page must appear and offer to email you a code.
2. Open `<address>/s/test`. It must **not** ask you to sign in. It shows a short "not found" message from cheaperdrive, such as `{"error":{"code":"not_found",...}}`.
3. Open `<address>/api/health` and sign in. It shows `{"status":"ok"}`.
4. Open `<address>` and try to sign in with an email that is not in the `Family` policy. Access must not let you in.

If check 1 sends you to "Sign in to Cloudflare" with a password box, One-time PIN is not turned on for the application (step 1, item 6). If check 2 asks you to sign in, check the path `s/*` and the **Bypass** action in step 2.

## Do not turn these on

These cover the whole Worker, so they would block share links:

- the **Protect with Cloudflare Access** toggle in the Deploy form;
- Worker-level Access (the **Access** tab on the Worker, "Protect this Worker behind Access"); <!-- verify label in live check -->
- the account-wide **Protect all Workers** setting on the **Workers & Pages** overview. <!-- verify label in live check -->

Docs: [Cloudflare Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/).

## If the wrong person became the owner

The owner role is stored in cheaperdrive's D1 database. You can move it with the Wrangler command-line tool. This changes your live database, so type carefully.

1. Install [Node.js](https://nodejs.org), then sign in to Cloudflare from a terminal: `npx wrangler login`. ([Wrangler](https://developers.cloudflare.com/workers/wrangler/install-and-update/))
2. Find your database name: in the Cloudflare dashboard, open **Storage & databases** > **D1 SQL database**. The Deploy form suggested `cheaperdrive`. <!-- verify label in live check -->
3. See who has signed in. The right person must be on this list, so they must have signed in once:

   ```sh
   npx wrangler d1 execute <database name> --remote --command "SELECT email, role FROM users;"
   ```

4. Move the owner role. Replace `right.person@example.com` with the right email, in lower case. The command demotes the current owner first and then promotes the right person, because cheaperdrive allows only one owner at a time. If the email is not in the list, it changes nothing.

   ```sh
   npx wrangler d1 execute <database name> --remote --command "UPDATE users SET role = 'member' WHERE role = 'owner' AND EXISTS (SELECT 1 FROM users WHERE email = 'right.person@example.com'); UPDATE users SET role = 'owner' WHERE email = 'right.person@example.com';"
   ```

5. Run the command from step 3 again. Exactly one row must say `owner`.
   - If no row says `owner`, the email in the second part did not match. Check it and run step 4 again. Until then cheaperdrive has no owner, and nobody new becomes owner either: only the very first person to sign in ever does.
6. If the person who became owner by mistake should not use cheaperdrive at all, remove their email from the `Family` policy. Removing them does not sign them out, so also end their current sign-in: in **Zero Trust** > **Team & Resources** > **Users**, select them, then **Revoke session**. <!-- verify label in live check --> ([Session management](https://developers.cloudflare.com/cloudflare-one/identity/users/session-management/))

`--remote` means the command runs against your real database, not a copy. Docs: [`wrangler d1 execute`](https://developers.cloudflare.com/d1/wrangler-commands/).
