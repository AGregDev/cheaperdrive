# Connect a PC

This guide connects a Windows PC to your family's cheaperdrive, so the cheaperdrive program can use your files there.

**This is an early version.** So far the program can only connect, show its state and disconnect. Offering files that stay on the PC, a Windows app with an installer, and backup come next. There is no download yet: you build the program from its source.

## Once per family: let programs sign in

The family owner does this once, in Cloudflare. It needs the finished [Access setup](access.md).

1. In the Cloudflare dashboard, go to **Zero Trust** > **Access controls** > **Applications**.
2. Find the application that covers your whole address, the one with the `Family` policy, not the one for share links. Select the three dots on its right, then **Edit**.
3. On the **Advanced settings** tab, turn on **Managed OAuth**.
4. Turn on **Allow loopback clients**. The program needs it to hear from your browser that you have signed in.
5. Set **Grant session duration** to 2 weeks. That is how long a PC stays signed in before it asks again.
6. Leave **Access token lifetime** at 15 minutes and select **Save**.

The website's sign-in and your share links stay as they were. Cloudflare marks this feature as beta. ([Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/))

## Get the program

1. Install [Git](https://git-scm.com) and [Rust](https://rustup.rs). Rust's installer offers to add the Microsoft C++ build tools it needs.
2. In a terminal:

   ```sh
   git clone https://github.com/AGregDev/cheaperdrive.git
   cd cheaperdrive
   cargo build --release -p cheaperdrive
   ```

3. The program is `target\release\cheaperdrive.exe`.

## Connect

1. In the same terminal, with your own address:

   ```sh
   .\target\release\cheaperdrive.exe connect https://cheaperdrive.yourname.workers.dev
   ```

2. Your browser opens. Sign in as you do on the website, and allow the program.
3. The terminal says `Connected to <address> as <your email>.`

The PC is now on the **PCs** page: open the account menu and select **PCs**. It has the computer's name. To choose another, use **Rename** there, or add `--name "Living room"` to the command.

`cheaperdrive status` shows what the PC is connected to. If it says that the sign-in has ended, run `connect` again; the PC keeps its place on the list.

Good to know:

- **The PC can do what you can do.** It acts as you, with all of your files.
- **The sign-in is kept in Windows Credential Manager**, for your Windows account only. Programs you run under that account can read it.
- **You can connect up to 20 PCs.** A PC can be connected to one cheaperdrive at a time.
- **If somebody else runs `connect` on the same PC**, it acts as them from then on. Your entry stays on your list until you disconnect it.

## Disconnect

On the PC, run `cheaperdrive disconnect`. It takes the PC off the list and forgets the sign-in.

From anywhere else, open **PCs** and select **Disconnect** next to it. The program on that PC stops working at once.

## A PC is lost or stolen

**Disconnecting is not enough.** Someone who gets into the PC could copy the sign-in out of it and use it without the program. Do both steps:

1. **You:** select **Disconnect** next to the PC on the **PCs** page.
2. **The family owner:** in the Cloudflare dashboard, go to **Zero Trust** > **Access controls** > **Applications**. Open the application from [Let programs sign in](#once-per-family-let-programs-sign-in), edit its `Family` policy, and remove the email address of the person who used the PC.

Leave the address out until the PC's sign-in has run out: 2 weeks after the person last connected the PC, if you set **Grant session duration** as above. Until then the person cannot use cheaperdrive either. Their files stay where they are. If you add the address back earlier, the sign-in on the PC may work again.

Cloudflare says it checks the policy again each time a program renews its sign-in, which is every 15 minutes. So the PC should lose access within 15 minutes. ([Managed OAuth settings](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/#managed-oauth-settings)) We have not tested this step yet.

**Do not rely on Revoke in the list of users.** In our test on 2026-12-23, a program's sign-in still worked after its user was revoked under **Team & Resources** > **Users**.

Also change the password of the email account the person signs in with, if the PC was signed in to it. Whoever reads that mail can get a new sign-in code.
