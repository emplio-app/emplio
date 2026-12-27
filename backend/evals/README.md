# Evals

Tests check code. Evals check the model: the same chats run through the same instructions the app uses, and each
answer is marked. Run them before changing any instructions or the model behind them.

One folder per behaviour:

```
evals/
  failures.ts               what went wrong in a run, in the terminal
  emplio.ts                 Emplio as the evals run it: the app's own instructions for a made-up business, and a
                            stand-in computer that answers commands without running them
  next-step-card/           the card under a reply (src/next-step.ts)
  client-work/              a firm's client work through the right door: a task, a saved job started with what was said,
                            an automation (schedule or each new client), a client or its details, a job saved, news
                            about work going (src/sandbox.ts clients and jobs rules; firm.ts is the made-up firm)
  client-records/           an agency's records kept right: what was said on a call, contacts, what was agreed, prices,
                            privacy, long pasted call notes; the reply judged for truth (firm.ts is a made-up agency)
  skills/                   does it read the skill that fits, and save one when a job is repeatable (src/sandbox.ts)
  automation-outcome/       how an automation's run ends: failed when its work didn't get done, done otherwise
                            (src/automations.ts runMessage, outcome)
```

Each folder has `cases.ts` (the chats, and what should happen), `scorers.ts` (how an answer is marked),
`scorers.test.ts` (the markers themselves, checked by `bun test`) and `<name>.eval.ts` (runs the app's own code over
the cases).

Learning happens in the chat itself: Emplio reads and saves skills there (`skills`). Nothing reads people's chats
afterwards for anyone else.

## Run

From `backend/`, with `OPENROUTER_API_KEY` set (in `.env`):

```bash
bun run evals                                  # every behaviour at once, each in its own process (~2 min), on this machine:
                                               # scores printed, each answer in .evals/<name>.jsonl, logs in .evals/<name>.log
bun run evals skills client-work               # some of them
EVAL_SEND=1 bun run evals                      # send the runs to Braintrust too (the free plan stops taking them after a while)
EVAL_CONCURRENCY=8 bun run evals               # fewer cases at a time per eval (default 24), if the provider throttles
bun run eval evals/client-work                     # one, the plain way
bun run eval evals/next-step-card              # one
EVAL_EXPERIMENT=card-shorter-rules bun run eval evals/next-step-card   # name the run, to compare later
EVAL_MODEL=google/gemini-3.8-flash bun run eval evals/next-step-card   # try another model on the same cases
bun run eval evals --no-send-logs              # no Braintrust account: scores print here only
bun evals/failures.ts <experiment name>        # what failed, and what the model wrote
EVAL_DUMP=a.jsonl bun run eval evals/client-work --no-send-logs   # keep each answer on disk
```

Everything runs on the Save money models (Haiku) unless `EVAL_MODEL` says otherwise: what holds on the cheapest holds on the dearer ones. The card keeps its own small model, as in the app.

Results go to [Braintrust](https://www.braintrust.dev) (free plan is enough), where two runs can be compared
case by case. Once: `bt login --oauth`, then `bt init` in the repo and pick your project. `.bt/` stays out of git.

Cases are sent to Braintrust, so never paste a real customer's chat: rewrite it with made-up names and numbers.

Adding a behaviour, or changing instructions with the evals: `.claude/skills/evals/SKILL.md`.
