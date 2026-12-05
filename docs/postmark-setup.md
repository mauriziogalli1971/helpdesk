# Postmark email setup

Support emails reach the app through Postmark's **inbound webhook**: Postmark receives the email, parses it, and POSTs JSON to `POST /api/webhooks/postmark`. The endpoint turns the email into a ticket, or appends it to the ticket it replies to.

## 1. Postmark server

1. Create a Postmark account and a **server** (e.g. "Helpdesk").
2. Open the server's **Default Inbound Stream** → **Settings**. Postmark gives you an inbound address like `<hash>@inbound.postmarkapp.com`.
3. Route the support address to it. Either:
   - forward `support@yourdomain` to the inbound address, or
   - set an **inbound domain** (MX record → `inbound.postmarkapp.com`) and use any address at that domain.

## 2. Webhook URL with basic auth

Set the stream's **Webhook URL** to:

```
https://<POSTMARK_WEBHOOK_USER>:<POSTMARK_WEBHOOK_PASSWORD>@<your-host>/api/webhooks/postmark
```

- The credentials must match `POSTMARK_WEBHOOK_USER` / `POSTMARK_WEBHOOK_PASSWORD` in the API env. The password must be at least 16 characters; generate one with `openssl rand -hex 24`.
- Use **https** in production: the credentials travel in the `Authorization` header.
- Postmark retries any non-200 response (10 times, from 1 minute to 6 hours). The endpoint is idempotent, so retries never create duplicates.
- Postmark's **Check** button sends a sample payload. It should answer 200 with `{"result":"created",…}`. In production that creates a real ticket from a fake sender, so a real email to the support address is the cleaner test.

### Troubleshooting a 401

The credentials are compared byte for byte: no trimming, no URL-decoding. Test them without Postmark (an empty payload creates nothing):

```bash
curl -i -u 'USER:PASSWORD' -H 'Content-Type: application/json' -d '{}' \
  https://<your-host>/api/webhooks/postmark
```

- **400** (invalid payload): the credentials are right; the webhook URL in Postmark is wrong. Special characters in the password (`@ : / # ? %`) break the URL or arrive still encoded, so use a hex password (`openssl rand -hex 24`).
- **401**: the API's env values differ from what you typed — look for stray quotes, spaces or newlines (on Railway: the raw editor of the app service's variables) and remember a changed variable only applies after the redeploy.

## 3. Local testing

Postmark can't reach `localhost`. Either:

- expose the API with a tunnel (e.g. `cloudflared tunnel --url http://localhost:3000`) and use the tunnel URL above, or
- post a payload yourself:

```bash
curl -u "$POSTMARK_WEBHOOK_USER:$POSTMARK_WEBHOOK_PASSWORD" \
  -H 'Content-Type: application/json' \
  http://localhost:3000/api/webhooks/postmark \
  -d '{
    "MessageID": "local-1",
    "FromFull": { "Email": "student@example.com", "Name": "A Student" },
    "Subject": "Cannot log in",
    "Date": "Sun, 22 Nov 2026 10:00:00 +0100",
    "TextBody": "I cannot log in to the course portal.",
    "Headers": [{ "Name": "Message-ID", "Value": "<local-1@mail.example.com>" }]
  }'
```

- To send a reply, change `MessageID` and the `Message-ID` header, and add `{ "Name": "In-Reply-To", "Value": "<local-1@mail.example.com>" }` to `Headers`. You can also put `[#<ticketId>]` in the subject.
- New tickets show on the **Tickets** page.

## Responses

| Result      | Meaning                                                                       |
| ----------- | ----------------------------------------------------------------------------- |
| `created`   | New ticket (`ticketId`)                                                       |
| `appended`  | Reply added to an existing open/resolved ticket                               |
| `duplicate` | Same Postmark `MessageID` or RFC `Message-ID` already stored: nothing changed |
| `ignored`   | Auto-reply (out-of-office, bulk/list mail): nothing stored                    |

Any of these returns 200. A missing or wrong password returns 401, and an invalid payload returns 400.

## Outbound: agent replies

Agents reply from the ticket page (`POST /api/tickets/:id/replies`); the API sends the email through Postmark's send API.

1. In the server's **Sender Signatures** (or **Domains**), confirm the support address you send from.
2. Copy the server's **API token** (Server → API Tokens).
3. Set in the API env:
   - `POSTMARK_SERVER_TOKEN` — the server API token.
   - `SUPPORT_EMAIL` — the confirmed sender address; also the domain of the `Message-ID`s we generate.
   - `POSTMARK_MESSAGE_STREAM` — optional, default `outbound` (the Default Transactional Stream).

Both `POSTMARK_SERVER_TOKEN` and `SUPPORT_EMAIL` are required in production. Without a token (development, E2E) replies are stored in the thread but **not sent**; the API logs `Outbound email not sent`.

Each reply carries its own `Message-ID`, `In-Reply-To` / `References` pointing at the thread, and the `[#<ticketId>]` subject token, so the student's answer lands in the same ticket. To simulate that answer locally, copy the reply's id from the DB (`message.emailMessageId`, e.g. via `npm run db:studio -w @ticket/api`) into the `In-Reply-To` header of the curl payload above.
