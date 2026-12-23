# Type O

**The AI SDK, in [Blood](https://blood-lang.org).** One type. Works with every model.

Type O is the universal donor: the blood type that works with everyone. This is a library for calling
AI models from Blood, with one interface over different providers.

> **Status: day one.** The name is here, the library isn't yet. Nothing below works until this note
> is gone.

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
text, tool calls, token counts and stop reasons. Each stream is also cut into pieces at every
possible point, because networks do that and the answer must not change.

The score will go here once there is one.

## License

[MIT](LICENSE). Type O is not affiliated with Vercel, Anomaly, OpenAI or Anthropic.
