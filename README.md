# Type O

**The AI SDK, in [Blood](https://blood-lang.org).** One type. Works with every model.

Type O is the universal donor: the blood type that works with everyone. This is a library for calling
AI models from Blood, with one interface over different providers.

> **Status: just started.** It can read Anthropic's event stream. It can't send a request yet, so
> it isn't usable.

## The plan

```blood
@derive(ai.Tool)
@ai.describe("Get the weather for a city")
struct GetWeather { city: str }

let reply = ai.stream(.{
    model: "anthropic/claude-opus-5-6",
    prompt: "Do I need an umbrella in Athens?",
    tools: [GetWeather],
}) { text => print(text) }?
```

This is a sketch, and the real API may look different.

- **Text**, all at once or streamed as it arrives
- **Tools as plain structs**: the compiler writes the schema the model sees
- **Typed answers**: get a struct back instead of loose JSON
- **A fake model for tests**: no key, no network, no cost
- **OpenAI and Anthropic first**

There won't be an agent framework or UI components.

## How it's tested

Vercel's [AI SDK](https://github.com/vercel/ai) is the answer key. Its repository includes saved
provider streams. We replay the same streams through the AI SDK and through Type O, then compare the
text, reasoning, tool calls, token counts and stop reasons.

| Provider | Same answer | Different | Not supported yet |
|---|---|---|---|
| Anthropic | 13 | 0 | 20 |
| OpenAI | | | not started |

"Not supported yet" is mostly tools that run on Anthropic's side, such as web search and code
execution. Type O reports those as `Skipped` instead of dropping them silently.

Networks cut streams anywhere, so each one is also replayed in pieces: 261,147 different cuts, and
none changed an answer.

To run it yourself, with Blood 0.0.19 and Node:

```sh
blood test
blood build replay.main -o replay-bin
(cd compare && npm ci && node compare.mjs)
./replay-bin --cut fixtures/anthropic
```

## License

[MIT](LICENSE), except the saved streams in [`fixtures`](fixtures), which come from the AI SDK under
Apache 2.0. Type O is not affiliated with Vercel, Anomaly, OpenAI or Anthropic.
