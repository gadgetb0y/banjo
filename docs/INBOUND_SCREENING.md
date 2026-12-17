# Screening the calls you don't answer

Banjo can answer the calls you miss or your phone silences, find out who is calling and why, and send
you the message. Spam calls end there: your phone doesn't ring, and there's no voicemail to delete.

Available since v0.1.24, and off by default. This is for calls **to you**. `SCREEN_CALLS` is a different
feature: it checks the calls Banjo is asked to **place**
([Agent setup](AGENT_SETUP.md#call-screening)).

## What happens on a call

1. Someone calls your usual number. If your phone rings and you answer, nothing changes: Banjo isn't
   involved.
2. If you don't answer, or your phone silences the caller, your carrier forwards the call to Banjo's
   number.
3. Banjo says it's your AI assistant, and asks who is calling and what it's about.

What you hear about depends on the call:

| The call | What Banjo does | What you get |
| --- | --- | --- |
| Someone with a real reason to call | Takes a message and says goodbye | The message, right away |
| Robocall, sales pitch, scam, or someone who won't say who they are | Ends the call | A line in the daily summary |
| A contact who leaves no message | | A missed-call alert, right away |
| An unknown caller who hangs up | | A line in the daily summary |

When Banjo can't tell whether a call is wanted, it's told to take a message.

On these calls Banjo books nothing, puts no one through to you, and is told to share nothing about you:
not where you are, your schedule, or how else to reach you. Links are stripped from callers' messages
before they reach you.

## Before you start

You need:

- **Banjo running all the time**, at a hostname that doesn't change. A laptop that sleeps misses calls.
  See [Running Banjo on an always-on Linux host](RUNBOOKS.md#running-banjo-on-an-always-on-linux-host).
- **Working notifications.** Set `NOTIFICATION_CHANNEL` to `pushover` or `twilio_sms`, and check that one
  arrives. With `none`, you never see the messages. Banjo doesn't keep a message's text unless
  `PERSIST_TRANSCRIPTS=true`, and then only as part of the call's transcript in Postgres.
- **Your contacts connected**, so Banjo knows who isn't a stranger (`CONTACTS_PROVIDER`). Optional, but
  without it you get no missed-call alerts for people you know.
- **A carrier that offers conditional call forwarding**: forwarding only the calls you don't answer.

**This replaces your carrier's voicemail.** Forwarded calls go to Banjo instead. If Banjo is down or
already on a call, the caller can't leave a message anywhere.

## Turn it on

Set up Banjo first and your phone last, so no real call is forwarded to a line that isn't ready.

### 1. Configure Banjo

In `.env`:

```bash
INBOUND_BOOKING_ENABLED=true     # lets Banjo answer its number at all, in either mode
INBOUND_MODE=screen              # screen calls instead of taking bookings
INBOUND_SCREEN_DIGEST_HOUR=20    # daily summary at 8 PM in CALENDAR_TIMEZONE, or off
```

Then restart Banjo. With Docker, `docker compose up -d app` picks up the new settings.

A Banjo number does one job at a time: with `INBOUND_MODE=screen`, callers can't book.

### 2. Point your Twilio number at Banjo

In the [Twilio console](https://console.twilio.com), open your phone number's voice configuration. Under
**A call comes in**, choose **Webhook**, method **HTTP POST**, and enter:

```text
https://<PUBLIC_HOSTNAME>/telephony/twilio/inbound
```

Save, then **call Banjo's number directly from another phone**. Banjo should answer, and your message
should arrive. Get this working before you touch your own phone's settings.

### 3. Set up your iPhone

Both settings are under **Settings → Apps → Phone** on recent iOS versions:

- **Screen Unknown Callers: Silence.** Calls from unsaved numbers no longer ring, and go on to Banjo.
  Skip this if you want unknown callers to ring first; Banjo then gets only the ones you don't answer.
- **Live Voicemail: off.** With it on, the iPhone answers silenced calls itself, and your carrier never
  forwards them.

On Android, the setup hasn't been tested. Turn off any feature that answers calls on the phone itself,
such as Pixel's Call Screen, for the same reason.

### 4. Forward the calls you don't answer

Dial the code from your own phone, with Banjo's 10-digit number in place of `<number>`:

| Carrier | Turn on | Turn off | Tested with Banjo? |
| --- | --- | --- | --- |
| AT&T | `**004*1<number>#` | `##004#` | Yes, December 2026 |
| T-Mobile | `**004*1<number>#` | `##004#` | No. The codes are from third-party guides |
| Verizon | `*71<number>` | `*73` | No. The codes are from [Verizon's support pages](https://www.verizonwireless.com/support/call-forwarding-faqs) |

On AT&T, check it took effect with `*#61#` (no answer), `*#62#` (unreachable) and `*#67#` (busy). Each
should show Banjo's number.

**Don't use the iPhone's own Call Forwarding switch.** It forwards every call, so your phone never rings.

### 5. Test the whole path

Call your own number from a phone that isn't in your contacts. Your phone should stay quiet, Banjo
should answer, and your message should arrive. Then hang up on it without speaking: that call should be
in the next daily summary.

## Adjust it

| Setting | Default | What it does |
| --- | --- | --- |
| `INBOUND_SCREEN_DIGEST_HOUR` | `20` | Hour of the daily summary (0-23), or `off`. Nothing is sent on a day with no calls |
| `INBOUND_MAX_CALL_MINUTES` | `10` | Banjo says goodbye and hangs up after this long |
| `INBOUND_MAX_CALLS_PER_CALLER_PER_DAY` | `5` | Answered calls per number in 24 hours. Contacts get four times as many |
| `INBOUND_MAX_UNKNOWN_CALLS_PER_DAY` | `30` | Answered calls in 24 hours from everyone not in your contacts. You're told when it's reached |

Past a limit, callers get a busy signal. You pay for every call Banjo answers, spam included: see
[What a call costs](../README.md#what-a-call-costs).

## Turn it off

Dial your carrier's turn-off code **first**. If you stop Banjo while calls are still forwarded, callers
reach nothing. Then set `INBOUND_BOOKING_ENABLED=false` and restart.

Afterwards, miss a call on purpose and check it reaches your carrier's voicemail. If it doesn't, ask your
carrier to restore voicemail forwarding. Turn Live Voicemail back on if you used it.

## If it doesn't work

| What you see | What to check |
| --- | --- |
| Silenced calls never reach Banjo | Live Voicemail is off, and the forwarding codes show Banjo's number |
| Calling Banjo's number directly gets a busy signal | `INBOUND_BOOKING_ENABLED=true`, Banjo was restarted, it isn't on another call, and no daily limit was reached |
| Banjo offers to book an appointment | `INBOUND_MODE=screen` is set, and Banjo is v0.1.24 or later |
| Banjo answers, but no message arrives | `NOTIFICATION_CHANNEL` works. For texts, see [SMS notifications aren't arriving](RUNBOOKS.md#sms-notifications-arent-arriving) |
| Banjo doesn't greet a contact by name | The carrier didn't verify the caller ID. Banjo still takes the message, and tells you the number wasn't verified |

Banjo's log has a line, `inbound call webhook received`, for every call that reaches it. If there's none,
the problem is in the forwarding or the Twilio webhook, not in Banjo.

## What to expect

- **It's new.** It has run on one person's AT&T iPhone since December 2026. The simulator and the scenario
  evals don't cover inbound calls yet, so there's no measured accuracy. Read the daily summary for
  the first couple of weeks, and look for numbers you recognize among the spam.
- **It doesn't block numbers.** It answers spam so you don't have to. The same caller can ring again, up
  to the daily limit.
- **One call at a time.** While Banjo is on any call, including one it placed for you, forwarded callers
  get a busy signal.
- **Inbound calls are never recorded.** With `PERSIST_TRANSCRIPTS=true`, their text is saved in Postgres
  and deleted after `TRANSCRIPT_RETENTION_DAYS`.

For how it's built, see [`src/inbound/screening.ts`](../src/inbound/screening.ts) and
[Limits on inbound calls](ARCHITECTURE.md#limits-on-inbound-calls).
