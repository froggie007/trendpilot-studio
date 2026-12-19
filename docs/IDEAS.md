# Ideas to ponder

## Macros and bots (to save AI Studio agent credits)
Goal: let ordinary scripts and one-tap routines do repetitive work, so the agent is only used for new thinking.

**For you, as the builder**
- `npm run check`: one command that runs every test and the type check. Run it before asking the agent to review anything. (Added.)
- `npm run release`: done (checks, scan, build, Android copy in one command).
- `npm run scan`: done (finds leftover business text and pasted secrets).
- `npm run i18n:report`: done (flags missing or untranslated phrases). Still to ponder: a helper that creates a new language file.
- Ask the agent once to write each script, then reuse it for free from then on.

**For your users, inside the app**
- "Weekly routine" button: done (plans a week, drafts from saved product facts, sends to the approval queue). Still to ponder: also scanning trends as part of the routine.
- Saved post templates the user can reuse with one tap (sale announcement, new product, customer question).
- Bulk follow-up: pick every "New" lead and prepare all their messages at once.
- Recurring reminders: "post on Tuesday", "check your leads on Friday".
- Rule: macros only prepare work. A person still approves anything before it goes out.

**To decide later**
- Whether routines run only when the app is open (simple, free) or on the server on a schedule (needs a scheduler and hosting that stays awake).
- How much AI each macro may use per run, so free users never get a surprise bill.

## Still on the main list
- Translate the deeper owner screens (business, trends, studio, approvals, results).
- Post calendar with reminders.
- Automatic emails sent by the server (needs an email provider key).
- Low-data mode switch inside the owner app (customer-facing pages are already lightweight).
- Review the Spanish and French wording with native speakers.
