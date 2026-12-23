<img src="assets/logo.png" alt="A blood bag labelled O negative" width="180">

# Type O

**The AI SDK, in [Blood](https://blood-lang.org).** Compatible with every type.

Type O is the universal donor: the blood type that works with everyone. This is a library for calling
AI models from Blood, with one interface over different providers.

> **Status: early.** Claude, GPT and a small Qwen3 running on our own computer have each held a real
> conversation through it, with tool calls and typed answers. Claude and GPT have also read pictures and
> PDFs and searched the web. xAI and OpenCode have only been reached with a made-up key, which they
> correctly refused. xAI is also checked against the AI SDK; OpenCode uses the same format as OpenAI but
> has no check of its own.
>
> **Blood's encryption (TLS) is pre-alpha and unaudited**, by its own description, and your API key
> travels over it. Use a key with a low spending limit.

## Use it

Add this to your `package.blood`, then run `blood pkg lock`. The `grants` let the HTTP and encryption
packages underneath reach the network and read your system's certificates.

```blood
    deps: [
        Dep {
            name: "ai"
            source: .Git { url: "https://github.com/oorestisime/type-o.git", rev: "d04b4a21541327751c010e029326e7089b8c7fee", path: "ai" }
            caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler]
        }
    ]
    grants: [
        Grant { via: ["ai", "http"], caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Grant { via: ["ai", "http.tls"], caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Grant { via: ["ai", "http", "schedule"], caps: [.Clock] }
        Grant { via: ["ai", "http", "tls"], caps: [.Fs] }
        Grant { via: ["ai", "http", "tls.io"], caps: [.Fs, .Net] }
    ]
```

Describe your tools as an enum. The doc comments tell the model when to use each one, and the compiler
makes sure you handle them all.

```blood
@derive(std.Json, ai.Toolset)
enum Tool {
    /// Get today's weather for a city.
    Weather { city: str },
}

pub fn main() fails { ai.Error, std.sys.IoError } {
    provide { ai.Host } {
        let model = ai.anthropic("claude-opus-5-6", std.sys.Env.var("ANTHROPIC_API_KEY") ?? "")
        let chat = ai.Chat.new("Answer in one sentence.")
        chat.user("Do I need an umbrella in Athens?")
        let answer = chat.run<Tool>(model) { move tool =>
            match tool { .Weather { city } => "$city: sunny, 31 degrees" }
        }?
        std.sys.Stdio.write_out("${answer.text}\n")?
    }
}
```

`run` calls the tools until the model is done. To show an answer as it's written, use `send`:

```blood
let answer = chat.send(model) { event =>
    if event is .Text { text } { std.sys.Stdio.write_out(text) ?? {} }
}?
```

### Typed answers

`ask` gives you a value of your own type instead of text:

```blood
@derive(std.Json, ai.Schema)
struct Trip {
    /// The city's name in English.
    city: str
    days: u8
    /// Only if the traveller mentioned one.
    budget: Option<u64>
}

chat.user("Three days in Athens, please.")
let trip = chat.ask<Trip>(model)?
```

It works for structs, enums without fields, lists and plain values. The provider is made to follow the
type, including `null` for an optional field. If the model refuses, is cut short or breaks a number limit,
you get an `ai.Error.WrongShape` with what it said.

### Pictures and PDFs

Show the model a PNG, JPEG, GIF, WebP or PDF. It works with typed answers too, so a photo of a receipt
can become your own `Receipt`:

```blood
chat.user_with("What did I spend?", [ai.Image.file("receipt.jpg")?])
let receipt = chat.ask<Receipt>(model)?
```

Use `ai.Pdf.file` for a PDF, and `Image.new(bytes)` or `Pdf.new(bytes)` for one you already have in
memory. Files are sent as they are, so shrink big ones first: providers have size limits. xAI doesn't take
PDFs this way.

Tools can show things as well. Use `run_with` and return an `ai.Output`, and an agent can look at its own
screen:

```blood
let seen = chat.run_with<Tool>(model) { move tool =>
    match tool { .Weather { city } => ai.Output { text: city, files: [ai.Image.file("sky.png")?] } }
}?
```

### Web search

Claude, GPT and Grok can search the web themselves. Turn it on, and the answer lists the pages it cites:

```blood
chat.web_search = true
chat.user("What's the newest Rust release?")
let found = chat.send(model) { _ => {} }?
for page in found.sources { std.sys.Stdio.write_out("${page.title} ${page.url}\n")? }
```

`ask` can search too, so a question about today can go straight into your own type. The exception is after
`run`: while the chat has your own tools, search with `run` and then `ask`. The provider charges for each
search. The Chat Completions format doesn't have it.

### Cost and effort

`chat.effort = .Some(.Low)` makes the model think less, for quicker and cheaper answers. It goes up to
`.Max`, though not every model knows every level.

Claude's prompt caching is on by itself once a conversation has tools or a second question. In our
four-step test, three quarters of the input came from the cache, which makes the input about 60% cheaper
at Anthropic's standard prices. OpenAI caches without being asked. Set `chat.cache = false` to turn
Claude's off.

There's a complete program in [`example`](example/main.blood).

### Providers

| | |
|---|---|
| `ai.anthropic(name, key)` | Claude |
| `ai.openai(name, key)` | GPT |
| `ai.xai(name, key)` | Grok |
| `ai.opencode(name, key, session)` | Any model on OpenCode, paid from your balance |
| `ai.opencode_go(name, key, app, session)` | An OpenCode Go subscription |
| `ai.Model.at(api, base, name, key)` | Any other server, including on your own computer |

Most other providers copied OpenAI's older format, Chat Completions. Give `Model.at` their address:

```blood
let hosted = ai.Model.at(.Completions, "https://openrouter.ai/api/v1", "some/model", key)
let local = ai.Model.at(.Completions, "http://localhost:8080/v1", "qwen3", "")
```

Groq is at `https://api.groq.com/openai/v1`, Mistral at `https://api.mistral.ai/v1` and DeepSeek at
`https://api.deepseek.com/v1`. We haven't tried these with a real key. Some servers ignore the format
`ask` requests. If the answer then doesn't fit your type, you get `WrongShape`, not a value of the wrong type.

For OpenAI's own models, use `ai.openai`: some of them refuse tools in the older format.

OpenCode [means Go for coding agents](https://opencode.ai/docs/console/go/#where-can-i-use-it) and asks
each one to send its own name, so `app` is required. Wait for the Blood release after 0.0.19 before using
it: 0.0.19 also sends the name `blood`.

### Tests

Your code only `needs { ai.Models }`, so a test can script the model. No key, no network, no cost:

```blood
test "it says no" {
    provide { ai.Fake([[.Text { text: "No." }, .Done { stop: .End, usage: ai.Usage {} }]]) } {
        let chat = ai.Chat.new("")
        chat.user("Umbrella?")
        assert chat.send(ai.anthropic("any", "key")) { _ => {} }?.text == "No."
    }
}
```

## Not there yet

Other tools that run on the provider's side, such as code execution, and files other than pictures and
PDFs. An agent framework and UI components aren't planned.

## How it's tested

Vercel's [AI SDK](https://github.com/vercel/ai) is the answer key.

**Reading.** Its repository includes saved provider streams. We replay them through the AI SDK and through
Type O, then compare the text, reasoning, tool calls, token counts, stop reasons, signatures and cited pages.

| Provider | Same answer | Different | Not supported yet |
|---|---|---|---|
| Anthropic | 14 | 0 | 19 |
| OpenAI | 13 | 0 | 22 |
| xAI | 4 | 0 | 3 |
| Chat Completions | 8 | 0 | 0 |

"Not supported yet" is mostly other tools that run on the provider's side, such as code execution. Type O reports
those as `Skipped` instead of dropping them silently.

Networks cut streams anywhere, so each one is also replayed in pieces: 841,392 different cuts, and none
changed an answer.

**Sending.** The AI SDK and Type O hold the same conversation with a local server, with a picture, a PDF,
a tool call, a web search and a typed answer, and we compare the requests. The few intended differences are listed in [`requests.mjs`](compare/requests.mjs).

To run it all yourself, with Blood 0.0.19 and Node:

```sh
blood test
blood build replay.main -o replay-bin
(cd compare && npm ci && node compare.mjs && node requests.mjs)
for p in anthropic openai xai completions; do ./replay-bin --cut fixtures/$p; done
```

## License

[MIT](LICENSE), except the saved streams in [`fixtures`](fixtures), which come from the AI SDK under
Apache 2.0. Type O is not affiliated with Vercel, Anomaly, OpenAI or Anthropic.
