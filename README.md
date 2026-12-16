# SwiftDispatch 2.1.1

**[Open SwiftDispatch in your browser](https://bhuvanbhuvi043.github.io/SwiftDispatch/)** · [Download the Windows app](https://github.com/bhuvanbhuvi043/SwiftDispatch/releases/latest)

The web edition runs on GitHub Pages. Paste a phone number or import Excel or CSV contacts, customize a message and preview each greeting. **Open in WhatsApp** passes the selected phone number and message to WhatsApp. Review the chat and press **Send** there. **Mark done** records your own progress in this tab. Refreshing clears the web session. Your desktop contacts and credentials stay on your computer.

To update the site from a development checkout, run `npm.cmd ci` and `npm.cmd run build:pages`. Commit the web source in `site/` and the generated `docs/` folder together. GitHub Pages publishes only `docs/` on the `main` branch.

## Windows edition

SwiftDispatch opens **WhatsApp Web** inside a Windows desktop app. Scan the QR code to chat manually. You can use this tab without Node.js, a SwiftDispatch login, a Meta developer account or API credentials.

## Start on Windows x64

1. Extract the complete Windows release ZIP to a writable folder. Open the inner **SwiftDispatch** folder containing **Start SwiftDispatch.cmd**. Keep the `desktop` folder and its files together. For a Git checkout, follow the source build instructions below before opening Workspace.
2. Connect to the internet and double-click **Start SwiftDispatch.cmd**. The app opens the official WhatsApp Web page.
3. On your phone, open WhatsApp. From the menu or Settings, select **Linked devices → Link a device** and scan the QR code on your computer.
4. Choose a chat, check the recipient, type your message and press **Send**.

The desktop app requires the **Microsoft Edge WebView2 Runtime**. If SwiftDispatch reports that the runtime is missing, install the x64 runtime from Microsoft and reopen the app. If the page fails to load, check your connection and choose **Try again** or **Refresh**.

**When you finish**, log out inside WhatsApp Web before closing SwiftDispatch. The WhatsApp tab uses a private WebView2 session, so expect to scan again after closing the window. On your phone, review **Linked devices** and log out any stale entries. Signing out of the optional workspace leaves WhatsApp Web open.

SwiftDispatch does not scrape chats or sync them into the workspace. QR linking supports manual chats only. It cannot launch or schedule campaigns, import chat history or provide delivery reports.

## Optional workspace

Open **Workspace** to manage contacts, write personalized drafts and review campaigns. This tab requires **Node.js 22.19 or newer** and a local workspace login. The packaged app includes the built interface and its runtime dependencies. Once installed, you can prepare and rehearse drafts offline.

Opening **Workspace** starts the local server if needed. Switching tabs keeps it running. Closing the desktop window stops the server it started. If a server was already running independently, it stays running until you stop it separately.

The first person to complete setup becomes the administrator. Choose a unique password of 12–200 characters and keep it in a password manager. All accounts share the address book and campaign history. Viewers can read and export records, including personal details. Operators can also manage contacts and templates, and create and send campaigns. Administrators manage connections and accounts under **Settings**.

### Prepare a draft

1. Go to **Contacts**. Import an XLSX, XLS or CSV file, paste a list or add a contact. Use text cells and international phone prefixes where possible. Check the worksheet, header row, phone and name columns, and default country. Review exclusions and duplicates before confirming. The sample sheet is for preview only.
2. Record where and when recipients gave permission. Confirm permission for a whole import only if the evidence applies to every new recipient. Contacts without permission stay out of campaigns. Record withdrawals under **Contacts → Opt-outs**. Deleting and reimporting a number preserves its opt-out. Record fresh permission individually before restoring it.
3. Select **New campaign**. Filter by group or tag and select recipients. Selecting all matching contacts includes every matching page. Check the count after changing filters.
4. Write a local draft or choose a saved message. Use `{{name}}`, `{{phone}}`, `{{group}}` or a field you kept during import. A missing name displays as “there”. Select **Rehearse** to review personalized messages without sending anything or changing delivery records.
5. Select **Save draft** before leaving the editor. Saving a draft does not schedule or launch it.

Each spreadsheet can contain up to 20,000 records, 100 columns and 600,000 cells within a 10 MB file. A campaign can include up to 20,000 recipients. Split large requests into smaller batches if necessary.

### Send one preview manually

In **Message preview**, check the intended recipient and text. Choose **Copy & open WhatsApp**. Select the matching chat yourself, verify the number, paste the text and press **Send**. Return to **Workspace** and select **Next recipient**. If the clipboard is unavailable, copy the selected text manually before opening WhatsApp. Copying or advancing a preview does not mark a contact as sent.

Workspace reports and the Inbox cover Cloud API activity. If someone asks to opt out in a manual chat, record that request in **Contacts → Opt-outs**.

## Optional automation with the WhatsApp Business Cloud API

### Start from a saved campaign

1. In **Workspace → Campaigns**, select **Continue draft**. Confirm the selected count in **Campaign automation**. A saved draft remains idle until you confirm a launch.
2. Choose **Set up automation**. An administrator can open **Meta apps** and follow the guide next to the connection fields. Choose **Save settings**, then **Check template access**. The QR login is for WhatsApp Web chats.
3. Choose **Return to campaign**. Select **Choose approved template** and pick the matching language and message. Selecting a template keeps your recipients and replaces the message text. To use your own wording, create a template in WhatsApp Manager and wait for approval, then refresh the templates here.
4. Review each personalized preview. For an immediate campaign select **Review campaign**, check the recipient count and message, tick the confirmation and choose **Send to** followed by the recipient count. For a future time, use **Schedule for later → Review schedule → Confirm schedule**.

For automated or scheduled campaigns and their delivery reports, an administrator can configure **Settings → Advanced**. This connection is separate from QR linking. You need a Meta app with access to the business account, its sending number and approved message templates. Review the [WhatsApp Business Platform overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform) and [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy) before launch.

Enter the connection details in **Advanced** or copy `.env.example` to `.env` and set server defaults before starting the workspace. Settings saved in `.private/connection.json` take precedence over the defaults.

| Setting | What to supply |
| --- | --- |
| `WA_GRAPH_VERSION` | A Graph API version supported by your Meta app. |
| `WA_PHONE_ID` | The numeric sending phone number ID from Meta. |
| `WA_WABA_ID` | The numeric WhatsApp Business Account ID. |
| `WA_ACCESS_TOKEN` | A token authorized to read the account’s templates and send WhatsApp messages. |
| `WA_APP_SECRET` | The Meta app secret used to verify incoming webhook signatures. |
| `WA_VERIFY_TOKEN` | A private verification string you choose and enter in both SwiftDispatch and Meta. |
| `WA_TEST_PHONE` | Optional test recipient in international format, including the country code. Add this number to Contacts with documented permission. |
| `PORT` | Optional local port. The default is 3000. |

Keep the workspace private. To receive delivery receipts, replies and opt-outs, configure a public HTTPS reverse proxy **only for the exact path** `/webhooks/whatsapp`. Forward GET and POST to `http://127.0.0.1:3000/webhooks/whatsapp` on this computer. Preserve the query string, raw body, content type and `X-Hub-Signature-256` header. Keep `/`, `/api` and all other routes off the public proxy.

Register the HTTPS callback URL and matching verification token in Meta. Subscribe the app to the business account’s `messages` events. Saving credentials alone does not verify webhook delivery. Confirm a real test receipt and reply before sending a campaign. Finish or stop outstanding campaigns, including scheduled ones, before changing connections.

### Review and send through the Cloud API

- Use **Check template access** in **Settings → Advanced**. **Templates** lists supported approved versions by name and language. Create or edit approved content in WhatsApp Manager and refresh the library. Local drafts are available for manual use.
- Map numbered or named body placeholders to contact fields or fixed values. Supported headers include static text, images, videos and documents. Media requires a public HTTPS URL that WhatsApp can fetch. Check privacy and access before linking documents. Previews can include static footers and supported fixed buttons. The library omits unsupported components such as variable button URLs.
- **Send test** sends one real message to the configured, opted-in test number after confirmation. Use a number you control. The draft and audience stay unchanged. A test recipient in the live audience can receive both messages.
- Check the message, audience and local time. Choose **Review campaign** or **Review schedule** and confirm. The server rechecks template approval and contact details. If the audience has changed, refresh contacts and review it again.
- Keep the computer awake and online, with the server and webhook proxy running. **Keep the desktop window open if it started the workspace server.** For an independent server, follow the browser instructions below. An overdue schedule can start when the server next runs. Use **Cancel schedule** before going offline if a late send would be inappropriate.

### Monitor and recover

**Pause** holds future submissions. **Stop** cancels pending work. Neither can recall a request already submitted. A server restart pauses interrupted active campaigns for review. Check campaign history before resuming.

| Status | Meaning |
| --- | --- |
| Submitted | Meta accepted a request. Delivery is still unconfirmed. |
| Sent, delivered or read | The latest confirmed WhatsApp receipt. These may arrive after the queue finishes. |
| Failed | The submission or delivery failed. Review the reason before creating a retry draft. |
| Uncertain | The response was interrupted or ambiguous. Check receipts and Meta’s records before resending. Retry drafts exclude these recipients. |
| Skipped or opted out | The server withheld a pending message, for example after a stop or withdrawal of permission. |

**Completed** means queue processing finished. Check **Reports** for individual outcomes and CSV or Excel downloads. Review **Inbox** for replies. Recognized commands such as `STOP` and `UNSUBSCRIBE` block further pending sends when the webhook arrives. Record requests in other wording manually.

## Browser workspace and development

To run the workspace independently, open PowerShell in the installed folder containing `package.json`, run `npm.cmd start` and open [the local workspace](http://127.0.0.1:3000). Use the port in `.env` if you changed it. Closing a browser tab leaves the server running. Press **Ctrl+C** in the server window for a controlled shutdown. Run only one server per workspace.

To start the server and open the workspace in your default browser in one step, run `& '.\Start SwiftDispatch.cmd' --browser` in PowerShell. If the built interface or dependencies are missing, this command uses npm to restore them. From the browser workspace, **Open WhatsApp Web** requests the desktop app. If that fails, you can choose to open WhatsApp Web in your browser instead. Your browser manages that session separately.

For a source checkout or after changing dependencies, keep the bundled `vendor` directory and run the following commands. Installing dependencies requires npm and internet access.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

- Use `npm.cmd run dev` for local development and `npm.cmd run check` to type-check, run automated tests and build the web interface.
- On Windows, run `.\desktop\Build.ps1` from the project folder to rebuild the desktop executable with the x64 .NET Framework compiler. The packaged executable is already compiled.
- To check both packaged components, run `& '.\Start SwiftDispatch.cmd' --check` in PowerShell with Node.js and the WebView2 Runtime installed. A startup check does not verify a WhatsApp account, QR login or delivery.

The Windows x64 app includes Microsoft.Web.WebView2 SDK components version 1.0.4370.26. See [third-party notices](THIRD-PARTY-NOTICES.txt), the [desktop license](desktop/LICENSE.txt) and [desktop notices](desktop/NOTICE.txt).

## Upgrading, storage and backups

- Stop old sending scripts and review their reports before using this version. Previous WhatsApp Web sessions and browser delivery flags do not transfer to the Cloud API. A preview provides no proof of delivery.
- In the original browser profile at the original local address, **Contacts → Import → Review previous local contacts** may be available. This opens eligible previous sheet data for review. Nothing is imported or sent automatically. Verify the source, phone mapping and consent again. Otherwise, use the original verified spreadsheet.
- Stop the workspace server before backing up. Copy the **entire `.private` folder** and any separately managed `.env` to protected storage. The SQLite database contains accounts, contacts, messages, consent records and campaign history. The backup does not transfer your linked WhatsApp Web session.
- On Windows, credentials saved through Settings use Windows Data Protection for the current Windows user. Separate `.env` files and non-Windows connection files are plaintext. Restrict access to these files, exported reports, old session folders and backups. Keep them out of source archives and repositories.
- To restore, stop the server, preserve the current workspace separately and restore the matching backup. Restore Windows settings with the same Windows user profile. For a different profile, move `connection.json` out of the restored `.private` folder before opening the workspace and re-enter your Meta settings. Check pending schedules and recent consent withdrawals before reconnecting to the internet. An old backup may omit recent sends or opt-outs.
