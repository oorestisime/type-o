<img src="assets/logo.png" alt="A blood bag labelled O negative" width="180">

# Type O

[![BloodPkg](https://bloodpkg.org/badge/oorestisime/type-o.svg)](https://bloodpkg.org/pkg/oorestisime/type-o/)

**The AI SDK, in [Blood](https://blood-lang.org).** Compatible with every type.

Type O is the universal donor: the blood type that works with everyone. This is a library for calling
AI models from Blood, with one interface over different providers.

> **Status: early.** Claude, GPT and a small Qwen3 running on our own computer have each held a real
> conversation through it, with tool calls and typed answers. Claude and GPT have also read pictures and
> PDFs and searched the web. We don't have keys for the other providers, so
> [the list](#providers) says how far each one is tested. If you have a key, tell us how it goes.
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
            source: .Git { url: "https://github.com/oorestisime/type-o.git", tag: "v0.1.2", path: "ai" }
            caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler]
        }
    ]
    grants: [
        Grant { source: .Blood, via: ["ai", "http"], caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Grant { source: .Blood, via: ["ai", "http.tls"], caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Grant { source: .Blood, via: ["ai", "http", "schedule"], caps: [.Clock] }
        Grant { source: .Blood, via: ["ai", "tls"], caps: [.Fs] }
        Grant { source: .Blood, via: ["ai", "http", "tls.io"], caps: [.Fs, .Net] }
    ]
```

This block is for Blood 0.0.27 or newer, which changed how `grants` are written. On an older one, use
[v0.1.1](https://github.com/oorestisime/type-o/tree/v0.1.1#use-it) and its install block.

**If your app already uses `http`**, Blood refuses some of these `grants`. A package in your own `deps` gets
its access there and can't have a `Grant` too, and every other package can have only one. So add just the
`Dep`, keep the `grants` you have, and run `blood pkg lock`. If any are missing, it prints them, ready to
paste. Then run it again. In a workspace, `grants` go in `workspace.blood`, and the `deps` of every member count.

Pasting it is the easy way: `blood pkg add` needs `--path ai` and `--caps`, and you still have to add the
`grants` yourself. Type O is early, so each 0.x version may change the API: pin a tag, and move to a newer
one when you're ready.

Describe your tools as an enum. The doc comments tell the model when to use each one, and the compiler
makes sure you handle them all.

```blood
@derive(std.Json, ai.Toolset)
enum Tool {
    /// Get today's weather for a city.
    Weather { city: str },
}

pub fn main() {
    provide { ai.Host } {
        let model = ai.anthropic("claude-opus-5-6", std.sys.Env.var("ANTHROPIC_API_KEY") ?? "")
        let chat = ai.Chat.new("Answer in one sentence.")
        chat.user("Do I need an umbrella in Athens?")
        try {
            let answer = chat.run<Tool>(model) { move tool =>
                match tool { .Weather { city } => "$city: sunny, 31 degrees" }
            }?
            std.sys.Stdio.write_out("${answer.text}\n") ?? {}
        } catch { e => std.sys.Stdio.eprintln("$e") }
    }
}
```

`run` calls the tools until the model is done. Without tools, use `send`, which also shows the answer as
it's written:

```blood
let answer = chat.send(model) { event =>
    if event is .Text { text } { std.sys.Stdio.write_out(text) ?? {} }
}?
```

### Agents

`run_with` is `run` with live output: it passes on the text as it's written and each tool call as it's made.
Its tools return an `ai.Output`, which can hold pictures and PDFs too, so an agent can look at its own
screen:

```blood
let seen = chat.run_with<Tool>(model, { event =>
    match event {
        .Text { text } => std.sys.Stdio.write_out(text) ?? {},
        .ToolCall { name, input, .. } => std.sys.Stdio.write_out("[$name $input]\n") ?? {},
        _ => {},
    }
}) { move tool =>
    match tool { .Weather { city } => ai.Output { text: city, files: [ai.Image.file("sky.png")?] } }
}?
```

Models often ask for several tools at once. `run_together` runs those at the same time, up to one per
processor core. The compiler refuses a handler that isn't safe to run that way:

```blood
let both = chat.run_together<Tool>(model, { _ => {} }) { tool =>
    match tool { .Weather { city } => ai.Output { text: "$city: sunny" } }
}?
```

To stop and carry on later, even after a restart, save the chat as text:

```blood
let saved = std.json.encode(chat)
let later = std.json.decode<ai.Chat>(saved)?
```

A saved chat holds everything said in it, including pictures, so keep it as safe as the conversation.

### MCP servers

Use the tools of an [MCP](https://modelcontextprotocol.io) server that runs on your computer:

```blood
let files = ai.Mcp.start("npx", ["-y", "@modelcontextprotocol/server-filesystem", "."], [])?
defer ai.Mcp.close(move files)
let found = chat.run_tools(model, files.tools(), { _ => {} }) { call => files.call(call)? }?
```

To offer your own tools as well, add them to the list and answer those calls with `handle`:

```blood
let tools = files.tools()
for own in ai.tools_of<Tool>() { tools.push(own.clone()) }
let mixed = chat.run_tools(model, tools, { _ => {} }) { call =>
    if files.has(call) { files.call(call)? } else {
        call.handle<Tool> { move tool => match tool { .Weather { city } => ai.Output { text: city } } }
    }
}?
```

A server is only given a few basics from your environment, such as `PATH`, and not your API keys. If it
needs more, pass it in the last list, such as `["GITHUB_TOKEN=$token"]`. Servers reached over the network
aren't supported yet.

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

If you already have a JSON Schema as text, give it to `send`, which asks for JSON in `answer.text`. Checking it
is up to you: it can be a refusal or cut short, and after a web search there can be other text in front. The
schema has to describe an object, and it stays set until you clear it:

```blood
chat.answer_schema = .Some(schema.clone())
let sent: Result<ai.Answer, ai.Error> = try chat.send(model) { _ => {} }
chat.answer_schema = .None
let answer = sent?
```

When you only know the choices while your program runs, such as your user's own folders, use `choose`. It
returns one of them, exactly as you wrote it:

```blood
let folder = chat.choose(model, folders)?
```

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

[Tools](#agents) can show pictures and PDFs as well.

### Web search

Claude, GPT, Grok and Gemini can search the web themselves. Turn it on, and the answer lists the pages it cites:

```blood
chat.web_search = true
chat.user("What's the newest Rust release?")
let found = chat.send(model) { _ => {} }?
for page in found.sources { std.sys.Stdio.write_out("${page.title} ${page.url}\n")? }
```

While it works, `event is .Search { what }` tells you what it's searching for or which page it opened.

`ask` can search too, so a question about today can go straight into your own type. The exception is after
`run`: while the chat has your own tools, search with `run` and then `ask`. The provider charges for each
search. The Chat Completions format doesn't have it.

### Cost and effort

`chat.effort = .Some(.Low)` makes the model think less, for quicker and cheaper answers. It goes up to
`.Max`, though not every model knows every level.

`chat.max_tokens = .Some(2_000)` limits how long each answer can get. With Claude and GPT, thinking counts
too. An answer that reaches the limit is cut off, and its `stop` is `.Length`.

Claude's prompt caching is on by itself once a conversation has tools or a second question. In our
four-step test, three quarters of the input came from the cache, which makes the input about 60% cheaper
at Anthropic's standard prices. OpenAI caches without being asked. Set `chat.cache = false` to turn
Claude's off.

### Time limits

`model.time_limit_ms = .Some(30_000)` gives up with `ai.Error.TimedOut` if an answer isn't complete within 30
seconds, retries included. If a try fails and there's no time for another, you get that error instead. Without
a limit, Type O waits as long as the answer keeps coming.

### When it goes wrong

Every call can fail with an [`ai.Error`](ai/event.blood). If the provider said no, it's a `.Provider`, with the
HTTP status:

```blood
let advice = match error {
    .Provider { status: .Some(401), .. } => "Check the API key.",
    .Provider { status: .Some(413), .. } => "That's too big. Send less at once.",
    .Provider { message, .. } if message.contains("credit balance") => "The Claude account is out of credit.",
    _ => if error.is_temporary() { "It's busy or can't be reached. Try again later." } else { "It didn't work." },
}
```

- When we tried a wrong key, Claude and GPT said 401, but Grok and Gemini 400.
- Busy is a 429 or a 5xx, such as Claude's 529. If the answer had already started, `status` is `.None`. GPT
  also says 429 when you're out of credit. `is_temporary` knows the difference.
- Claude can report an account without credit as a plain 400. Then only the message gives it away.
- `message` can be a server's whole error page, just as it came, and `"$error"` includes it. Take care where
  you log or show it.

With `send` and `run`, a refusal is not an error, and neither is an answer cut off for its length. Look at
`answer.stop`: `.End` is a complete answer, `.Refused` and `.Length` aren't. `ask` and `choose` fail with
`WrongShape` when what came can't be read as the value you asked for.

For each request, Type O tries up to twice more when an error is temporary and none of the answer has arrived,
unless the provider asks it to wait over a minute. It never goes past `time_limit_ms`: without time for another
try, you get the last error. `run` makes several requests, and each starts afresh. That's `ai.Retry`, which is part of `ai.Host`. To do without it, provide `ai.Live` once
more inside, or leave `ai.Retry` out where you list the layers yourself, as [below](#servers):

```blood
provide { ai.Host } {
    provide { ai.Live } { ask_once() }
}
```

### Servers

A connection belongs to one thread, so give each worker its own. Then one slow answer doesn't hold up the
rest:

```blood
layer Workers(model: ai.Model): http.WorkerHandler needs { std.sys.Net, std.sys.Dns, std.sys.Poll, std.sys.Clock, std.sys.Random, std.sys.TlsRoots } {
    fn handle(_meta: http.RequestMeta, mut req: http.Request, _body: http.CompletedBody) -> http.Outcome {
        provide { http.DnsLookup, tls.Unaudited, http.tls.Live, ai.Live, ai.Retry } {
            .Reply(reply(model, std.text.from_utf8_lossy(req.body_bytes())))
        }
    }
}
```

Listing the layers yourself like this takes `http`, `http.tls` and `tls` in your own `deps`. It's also how to
use other encryption: `ai.Host` always uses Blood's own, `tls.Unaudited`, even inside a `provide` with another
`tls.Tls` layer. Put yours in its place.

[`server`](server/main.blood) is the whole program. With eight workers, eight answers that took a second each
were all done in one second.

### Complete programs

[`example`](example/main.blood) is the program above. [`research`](research/main.blood) is a research agent for
the terminal: it searches the web, shows what it's looking at, answers with sources and takes follow-up
questions. To try it, clone this repository, set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, and run:

```sh
blood run research.main -- "Is it safe to drink the tap water in Athens?"
```

### Providers

| | | Tested |
|---|---|---|
| `ai.anthropic(name, key)` | Claude | For real |
| `ai.openai(name, key)` | GPT | For real |
| `ai.gemini(name, key)` | Gemini | Against the AI SDK |
| `ai.xai(name, key)` | Grok | Against the AI SDK |
| `ai.zai(name, key)` | GLM | Requests only, against the AI SDK |
| `ai.openrouter(name, key)` | Any model on OpenRouter | Not yet; same format as GPT |
| `ai.vercel(name, key)` | Any model on Vercel's AI Gateway | Not yet; same format as GPT |
| `ai.opencode(name, key, session)` | Any model on OpenCode, paid from your balance | Not yet; same format as GPT |
| `ai.opencode_go(name, key, app, session)` | An OpenCode Go subscription | Not yet |
| `ai.Model.at(api, base, name, key)` | Any other server, including on your own computer | A local Qwen3, for real |

"Against the AI SDK" means [the comparison below](#how-its-tested), without a real key. We did reach every
one of these servers except OpenCode Go with a made-up key, and each refused it with a clear error.

Most other providers copied OpenAI's older format, Chat Completions. Give `Model.at` their address up to
`/v1`, without a slash at the end. Type O adds the rest, such as `/chat/completions`:

```blood
let hosted = ai.Model.at(.Completions, "https://api.groq.com/openai/v1", "some-model", key)
let local = ai.Model.at(.Completions, "http://localhost:8080/v1", "qwen3", "")
```

Without `https`, and without a key, only `http://localhost` and `http://127.0.0.1` work. Other addresses on a
private network, such as `192.168.1.5`, don't work at all yet.

Mistral is at `https://api.mistral.ai/v1` and DeepSeek at `https://api.deepseek.com/v1`. We haven't tried
these with a real key.

Some Chat Completions servers can't hold an answer to a type. Set `model.knows_schemas = false`, and `ask` describes the type
to the model in words instead. `ai.zai` does this by itself. An answer that doesn't fit is still a
`WrongShape`, never a value of the wrong type.

For OpenAI's own models, use `ai.openai`: some of them refuse tools in the older format.

OpenCode [means Go for coding agents](https://opencode.ai/docs/console/go/#where-can-i-use-it) and asks
each one to send its own name, so `app` is required. Use Blood 0.0.22 or newer for it: 0.0.20 also sends
the name `blood`.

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

`ask` and `choose` read what the model would really send, which is JSON. For `choose`, and for `ask` with
anything but a struct, that's `{"answer": …}`, such as `{"answer": "Work"}`.

To test a failure, write your own `ai.Models` and `provide { Busy }`:

```blood
layer Busy: ai.Models {
    fn answer(_model: ai.Model, _chat: ai.Chat, _emit: |move ai.Event|) fails { ai.Error } {
        fail .Provider { status: .Some(529), kind: "overloaded_error", message: "Overloaded", wait_ms: .None }
    }
}
```

## Not there yet

MCP servers over the network, other tools that run on the provider's side, such as code execution, and files other than pictures and
PDFs. An agent framework and UI components aren't planned.

## How it's tested

Vercel's [AI SDK](https://github.com/vercel/ai) is the answer key.

**Reading.** Its repository includes saved provider streams. We replay them through the AI SDK and through
Type O, then compare the text, reasoning, tool calls, token counts, stop reasons, signatures, searches and
cited pages.

| Provider | Same answer | Different | Not supported yet |
|---|---|---|---|
| Anthropic | 14 | 0 | 19 |
| OpenAI | 13 | 0 | 22 |
| xAI | 4 | 0 | 3 |
| Gemini | 8 | 0 | 0 |
| Chat Completions | 8 | 0 | 0 |

"Not supported yet" is mostly other tools that run on the provider's side, such as code execution. Type O reports
those as `Skipped` instead of dropping them silently. For Gemini we left out two streams that make pictures,
which Type O doesn't do.

Networks cut streams anywhere, so each one is also replayed in pieces: 880,122 different cuts, and none
changed an answer.

**Sending.** The AI SDK and Type O hold the same conversation with a local server, with a picture, a PDF,
a tool call, a web search and a typed answer, and we compare the requests. The few intended differences are listed in [`requests.mjs`](compare/requests.mjs).

**MCP.** We run five real servers through the AI SDK and Type O, four with the current protocol and one with
the older one. They offer the same tools and give the same answers.

To run it all yourself, with Blood 0.0.27, Node and [uv](https://docs.astral.sh/uv/):

```sh
blood test
blood build replay.main -o replay-bin
(cd compare && npm ci && node compare.mjs && node requests.mjs && node mcp.mjs)
for p in anthropic openai xai gemini completions; do ./replay-bin --cut fixtures/$p; done
```

## License

[MIT](LICENSE), except the saved streams in [`fixtures`](fixtures), which come from the AI SDK under
Apache 2.0. Type O is not affiliated with Vercel, Anomaly, OpenAI, Anthropic or Google.
