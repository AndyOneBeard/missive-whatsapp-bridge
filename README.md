# Missive ↔ WhatsApp bridge

A tiny express service that mirrors WhatsApp Cloud API messages into a Missive Custom Channel and relays Missive replies back to WhatsApp.

## What you need
1) Missive account with a Custom Channel created. Note the Account ID and set an outbound webhook URL to `https://your-host/missive/outbound`. Set a Signature secret and copy it into `.env`.
2) A Missive API token from Settings → API.
3) Meta WhatsApp Cloud API set up with a webhook that points to `https://your-host/meta/webhook`. Put the same Verify Token in Meta and the `.env`.
4) The WhatsApp Business phone number id and a permanent access token in `.env`.

## Deploy
- Any Node host will work. Examples: Railway, Render, Fly.io, Heroku, or a serverless function that supports express style apps.
- `npm install`
- `cp .env.example .env` then fill values
- `npm start`

## Missive API calls used
- Create incoming message: POST https://public.missiveapp.com/v1/messages with fields `account`, `from_field`, `to_fields`, `body`.
- Outbound webhook payload received at `/missive/outbound` to relay replies.

## Notes
- The bridge does simple text. You can extend to images or templates by detecting WhatsApp payload types and using Missive attachments plus WhatsApp media endpoints.
- For new chats you can route into a team inbox by setting TEAM_INBOX_ID.
- Phone numbers are normalised for GB if they start with 0. Adjust as needed.
